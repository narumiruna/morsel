import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { runInNewContext } from "node:vm"
import { publishRepository } from "./release.mjs"

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url))
const workspaceNames = ["client", "viewer"]
const gitEnvironment = {
  ...process.env,
  GIT_AUTHOR_NAME: "Release Test",
  GIT_AUTHOR_EMAIL: "release-test@example.invalid",
  GIT_COMMITTER_NAME: "Release Test",
  GIT_COMMITTER_EMAIL: "release-test@example.invalid",
}

async function json(path) {
  return JSON.parse(await readFile(path, "utf8"))
}

function git(root, ...args) {
  const result = spawnSync("git", ["-c", "commit.gpgsign=false", ...args], {
    cwd: root,
    encoding: "utf8",
    env: gitEnvironment,
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}

async function fixture(t, version = "0.0.1") {
  const root = await mkdtemp(join(tmpdir(), "morsel-release-test-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const path of [
    ".changenote/config.json",
    ".changenote/README.md",
    "scripts/check-release-lock.mjs",
    ...workspaceNames.map((workspace) => `packages/${workspace}/package.json`),
  ]) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await copyFile(join(repositoryRoot, path), join(root, path))
  }
  const pkg = await json(join(repositoryRoot, "package.json"))
  const lock = await json(join(repositoryRoot, "package-lock.json"))
  pkg.version = version
  lock.version = version
  lock.packages[""].version = version
  await writeFile(join(root, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`)
  await writeFile(join(root, "package-lock.json"), `${JSON.stringify(lock, null, 2)}\n`)
  await writeFile(join(root, "CHANGELOG.md"), `# Morsel\n\n## ${version}\n\nInitial release.\n`)
  git(root, "init", "--quiet", "--initial-branch=main")
  git(
    root,
    "add",
    "--",
    "package.json",
    "package-lock.json",
    "CHANGELOG.md",
    ".changenote",
    "scripts/check-release-lock.mjs",
    "packages",
  )
  git(root, "commit", "--quiet", "-m", "test: initialize release fixture")
  return root
}

function run(root, command, ...args) {
  return execFileSync(command, args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim()
}

function add(root, bump, summary = `Repository ${bump} change.`, target = "morsel") {
  return run(root, "changenote", "add", `--${bump}`, target, "--message", summary)
}

function status(root) {
  return JSON.parse(run(root, "changenote", "status"))
}

function versionRepository(root) {
  return JSON.parse(run(root, "npm", "run", "--silent", "release:version"))
}

test("changenote plans only the repository and status does not write files", async (t) => {
  const root = await fixture(t)
  assert.match(add(root, "patch"), /\.changenote\/.+\.md$/)
  const before = git(root, "status", "--porcelain")
  assert.deepEqual(status(root), [
    {
      package: "morsel",
      old_version: "0.0.1",
      version: "0.0.2",
      bump: "patch",
      tag: "v0.0.2",
      notes: ["Repository patch change."],
    },
  ])
  assert.equal(git(root, "status", "--porcelain"), before)
})

for (const [types, version] of [
  [["patch"], "0.0.2"],
  [["minor"], "0.1.0"],
  [["major"], "1.0.0"],
  [["patch", "minor", "patch"], "0.1.0"],
  [["minor", "major"], "1.0.0"],
]) {
  test(`${types.join(" + ")} versions the repository once as ${version}`, async (t) => {
    const root = await fixture(t)
    const before = await json(join(root, "package-lock.json"))
    for (const [index, type] of types.entries()) add(root, type, `Change ${index}: ${type}.`)
    git(root, "add", "--", ".changenote")
    git(root, "commit", "--quiet", "-m", "test: add repository change notes")
    const head = git(root, "rev-parse", "HEAD")

    const plan = status(root)
    assert.deepEqual(versionRepository(root), plan)
    assert.equal(plan.length, 1)
    assert.equal(plan[0].tag, `v${version}`)
    assert.equal((await json(join(root, "package.json"))).version, version)
    before.version = version
    before.packages[""].version = version
    assert.deepEqual(await json(join(root, "package-lock.json")), before)
    const changelog = await readFile(join(root, "CHANGELOG.md"), "utf8")
    assert.ok(changelog.includes(`## ${version}\n`))
    assert.ok(changelog.indexOf(`## ${version}\n`) < changelog.indexOf("## 0.0.1\n"))
    for (const [index, type] of types.entries())
      assert.ok(changelog.includes(`Change ${index}: ${type}.`))
    assert.deepEqual((await readdir(join(root, ".changenote"))).sort(), [
      "README.md",
      "config.json",
    ])
    assert.deepEqual(status(root), [])
    assert.equal(git(root, "status", "--porcelain", "--", "packages"), "")
    assert.equal(git(root, "rev-parse", "HEAD"), head)
    assert.equal(git(root, "tag", "--list"), "")
  })
}

test("no pending notes leaves release files unchanged", async (t) => {
  const root = await fixture(t)
  assert.deepEqual(status(root), [])
  assert.deepEqual(versionRepository(root), [])
  assert.equal(git(root, "status", "--porcelain"), "")
})

test("only morsel notes can be created or consumed", async (t) => {
  const root = await fixture(t)
  for (const target of ["client", "viewer", "@narumitw/morsel-client", "@narumitw/morsel-viewer"]) {
    assert.throws(() => add(root, "patch", "Invalid target.", target), /unknown package/)
  }
  assert.equal(git(root, "status", "--porcelain"), "")
  const path = join(root, ".changenote/invalid.md")
  const note = "---\nmorsel: patch\nviewer: minor\n---\n\nInvalid target.\n"
  await writeFile(path, note)
  const before = git(root, "status", "--porcelain")
  assert.throws(() => status(root), /unknown package viewer/)
  assert.throws(() => versionRepository(root), /unknown package viewer/)
  assert.equal(git(root, "status", "--porcelain"), before)
  assert.equal(await readFile(path, "utf8"), note)
})

for (const [description, corrupt] of [
  [
    "wrong root lock name",
    (lock) => {
      lock.name = "wrong"
    },
  ],
  [
    "wrong root lock version",
    (lock) => {
      lock.version = "9.0.0"
    },
  ],
  ["missing root package entry", (lock) => delete lock.packages[""]],
  ["missing workspace", (lock) => delete lock.packages["packages/viewer"]],
  [
    "wrong workspace name",
    (lock) => {
      lock.packages["packages/viewer"].name = "wrong"
    },
  ],
  [
    "wrong root package entry version",
    (lock) => {
      lock.packages[""].version = "9.0.0"
    },
  ],
  [
    "wrong workspace version",
    (lock) => {
      lock.packages["packages/viewer"].version = "9.0.0"
    },
  ],
  [
    "missing dependency",
    (lock) => {
      delete lock.packages["packages/viewer"].dependencies
    },
  ],
  [
    "wrong dependency",
    (lock) => {
      lock.packages[""].devDependencies.semver = "9.0.0"
    },
  ],
]) {
  test(`${description} lock metadata fails before any release files change`, async (t) => {
    const root = await fixture(t)
    add(root, "patch")
    const path = join(root, "package-lock.json")
    const lock = await json(path)
    corrupt(lock)
    await writeFile(path, `${JSON.stringify(lock, null, 2)}\n`)
    const before = git(root, "diff")
    const notes = await readdir(join(root, ".changenote"))
    assert.throws(() => versionRepository(root), /package-lock\.json must (match|describe)/)
    assert.equal(git(root, "diff"), before)
    assert.deepEqual(await readdir(join(root, ".changenote")), notes)
    assert.deepEqual(await readdir(join(root, "packages/viewer")), ["package.json"])
  })
}

async function publication(t, root, state = {}) {
  const bin = await mkdtemp(join(tmpdir(), "morsel-release-commands-"))
  t.after(() => rm(bin, { recursive: true, force: true }))
  const log = join(bin, "commands.jsonl")
  await writeFile(log, "")
  const stub = [
    "#!/usr/bin/env node",
    'const { appendFileSync } = require("node:fs")',
    'const { basename } = require("node:path")',
    "const state = JSON.parse(process.env.RELEASE_TEST_STATE)",
    "const command = basename(process.argv[1])",
    "const args = process.argv.slice(2)",
    'appendFileSync(process.env.RELEASE_TEST_LOG, JSON.stringify([command, ...args]) + "\\n")',
    'if (command === "gh" && args[0] === "api") {',
    '  if (state.apiFailure) { console.error("GitHub API failed"); process.exit(1) }',
    '  console.log(state.releasedTags.join("\\n"))',
    '} else if (command === "git" && args[0] === "tag" && args[1] === "--list") {',
    '  console.log(state.tags.join("\\n"))',
    '} else if (command === "git" && args[0] === "merge-base") process.exit(state.foreignTag ? 1 : 0)',
    'else if (command === "git" && args[0] === "tag") process.exit(state.tagFailure ? 1 : 0)',
    'else if (command === "git" && args[0] === "push") process.exit(state.pushFailure ? 1 : 0)',
    'else { console.error("Unexpected release command", command, args); process.exit(90) }',
  ].join("\n")
  for (const command of ["git", "gh", "npm"]) {
    await writeFile(join(bin, command), stub)
    await chmod(join(bin, command), 0o700)
  }
  const env = {
    ...process.env,
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    RELEASE_TEST_LOG: log,
    RELEASE_TEST_STATE: JSON.stringify({
      tags: ["v0.0.1"],
      releasedTags: ["v0.0.1"],
      ...state,
    }),
  }
  const calls = async () =>
    (await readFile(log, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  return {
    env,
    run: () => publishRepository(root, env),
    calls,
    writes: async () =>
      (await calls()).filter(
        ([command, operation, argument]) =>
          command === "git" &&
          (operation === "push" || (operation === "tag" && argument !== "--list")),
      ),
  }
}

test("publication creates only the root tag without changing package versions", async (t) => {
  const root = await fixture(t, "0.0.2")
  const command = await publication(t, root)
  assert.equal(await command.run(), "v0.0.2")
  assert.deepEqual(await command.writes(), [
    ["git", "tag", "v0.0.2"],
    ["git", "push", "origin", "refs/tags/v0.0.2"],
  ])
  assert.equal(git(root, "status", "--porcelain"), "")
})

test("publication supports a repository with no stable tags", async (t) => {
  const root = await fixture(t, "0.0.2")
  const command = await publication(t, root, {
    tags: ["v1.0.0-beta.1"],
    releasedTags: [],
  })
  assert.equal(await command.run(), "v0.0.2")
  assert.equal((await command.writes()).length, 2)
})

test("completed publication is a no-op, including repeated main pushes", async (t) => {
  const root = await fixture(t)
  const command = await publication(t, root)
  assert.equal(await command.run(), null)
  assert.equal(await command.run(), null)
  assert.deepEqual(await command.writes(), [])
})

test("pending change notes are left for the action's version PR", async (t) => {
  const root = await fixture(t, "0.0.2")
  add(root, "patch")
  add(root, "minor")
  const before = git(root, "status", "--porcelain")
  const command = await publication(t, root)
  assert.equal(await command.run(), null)
  assert.deepEqual(await command.writes(), [])
  assert.equal(git(root, "status", "--porcelain"), before)
  assert.equal((await json(join(root, "package.json"))).version, "0.0.2")
})

for (const released of [true, false]) {
  test(`an outdated root with pending change notes cannot bypass ${released ? "published" : "unreleased"} tags`, async (t) => {
    const root = await fixture(t, "0.0.1")
    add(root, "patch")
    const before = git(root, "status", "--porcelain")
    const command = await publication(t, root, {
      tags: ["v0.1.0"],
      releasedTags: released ? ["v0.1.0"] : [],
    })
    await assert.rejects(command.run(), /older than v0\.1\.0/)
    assert.deepEqual(await command.writes(), [])
    assert.equal(
      (await command.calls()).some(([command]) => command === "gh"),
      false,
    )
    assert.equal(git(root, "status", "--porcelain"), before)
    assert.equal((await json(join(root, "package.json"))).version, "0.0.1")
  })
}

test("an invalid stable root with pending change notes cannot bypass recovery", async (t) => {
  const root = await fixture(t)
  add(root, "patch")
  const path = join(root, "package.json")
  await writeFile(path, JSON.stringify({ ...(await json(path)), version: "0.1.1-beta.1" }))
  const before = git(root, "status", "--porcelain")
  const command = await publication(t, root, { tags: ["v0.1.0"], releasedTags: [] })
  await assert.rejects(command.run(), /stable semantic version/)
  assert.deepEqual(await command.writes(), [])
  assert.equal(
    (await command.calls()).some(([command]) => command === "gh"),
    false,
  )
  assert.equal(git(root, "status", "--porcelain"), before)
})

test("an equal baseline permits only a root patch version PR", async (t) => {
  const root = await fixture(t, "0.1.0")
  add(root, "patch")
  git(root, "add", "--", ".changenote")
  git(root, "commit", "--quiet", "-m", "test: add patch to published baseline")
  const head = git(root, "rev-parse", "HEAD")
  const command = await publication(t, root, { tags: ["v0.1.0"], releasedTags: ["v0.1.0"] })
  assert.equal(await command.run(), null)
  const plan = status(root)
  assert.equal(plan.length, 1)
  assert.equal(plan[0].package, "morsel")
  assert.equal(plan[0].old_version, "0.1.0")
  assert.equal(plan[0].version, "0.1.1")
  assert.deepEqual(versionRepository(root), plan)
  assert.equal((await json(join(root, "package.json"))).version, "0.1.1")
  assert.deepEqual(status(root), [])
  assert.equal(git(root, "status", "--porcelain", "--", "packages"), "")
  assert.deepEqual(await command.writes(), [])
  assert.equal(git(root, "rev-parse", "HEAD"), head)
  assert.equal(git(root, "tag", "--list"), "")

  git(root, "add", "--", "package.json", "package-lock.json", "CHANGELOG.md", ".changenote")
  git(root, "commit", "--quiet", "-m", "chore(release): version repository")
  assert.equal(await command.run(), "v0.1.1")
})

test("a retry recovers an unreleased tag before processing newer change notes", async (t) => {
  const root = await fixture(t, "0.0.3")
  add(root, "minor")
  const before = await readdir(join(root, ".changenote"))
  const command = await publication(t, root, { tags: ["v0.0.2", "v0.0.1"] })
  assert.equal(await command.run(), "v0.0.2")
  assert.deepEqual(await command.writes(), [])
  assert.deepEqual(
    (await command.calls()).find(
      ([command, operation]) => command === "git" && operation === "merge-base",
    ),
    ["git", "merge-base", "--is-ancestor", "v0.0.2^{commit}", "HEAD"],
  )
  assert.deepEqual(await readdir(join(root, ".changenote")), before)
})

test("recovery still permits a root-only version PR for pending change notes", async (t) => {
  const root = await fixture(t, "0.0.2")
  add(root, "minor")
  git(root, "add", "--", ".changenote")
  git(root, "commit", "--quiet", "-m", "test: add pending release during recovery")
  const command = await publication(t, root, { tags: ["v0.0.2", "v0.0.1"] })
  const tag = await command.run()
  assert.equal(tag, "v0.0.2")
  assert.equal(versionRepository(root)[0].version, "0.1.0")
  assert.equal((await json(join(root, "package.json"))).version, "0.1.0")
  assert.deepEqual(await command.writes(), [])
  assert.deepEqual((await readdir(join(root, ".changenote"))).sort(), ["README.md", "config.json"])
})

for (const [description, version, state, expected] of [
  ["older version", "0.0.1", { tags: ["v0.0.2"], releasedTags: ["v0.0.2"] }, /older than/],
  ["prerelease", "0.0.2-beta.1", {}, /stable semantic version/],
  ["foreign unreleased tag", "0.0.2", { tags: ["v0.0.2"], foreignTag: true }, /is not on main/],
  ["GitHub API failure", "0.0.2", { apiFailure: true }, /GitHub API failed/],
]) {
  test(`publication rejects ${description} without tagging`, async (t) => {
    const root = await fixture(t, version)
    const command = await publication(t, root, state)
    await assert.rejects(command.run(), expected)
    assert.deepEqual(await command.writes(), [])
  })
}

for (const [description, entries] of [
  ["missing", "## 0.0.1\n\nInitial release."],
  ["duplicate", "## 0.0.2\n\nFirst.\n\n## 0.0.2\n\nSecond."],
]) {
  test(`publication rejects a ${description} root changelog entry`, async (t) => {
    const root = await fixture(t, "0.0.2")
    await writeFile(join(root, "CHANGELOG.md"), `# Morsel\n\n${entries}\n`)
    const command = await publication(t, root)
    await assert.rejects(command.run(), /expected exactly one changelog entry/)
    assert.deepEqual(await command.writes(), [])
  })
}

test("publication rejects workspace notes without creating tags", async (t) => {
  const root = await fixture(t, "0.0.2")
  await writeFile(
    join(root, ".changenote/invalid.md"),
    '---\n"@narumitw/morsel-client": patch\n---\n\nWrong release target.\n',
  )
  const command = await publication(t, root)
  await assert.rejects(command.run(), /unknown package @narumitw\/morsel-client/)
  assert.deepEqual(await command.writes(), [])
})

for (const [description, state, writes] of [
  ["tag creation", { tagFailure: true }, [["git", "tag", "v0.0.2"]]],
  [
    "tag push",
    { pushFailure: true },
    [
      ["git", "tag", "v0.0.2"],
      ["git", "push", "origin", "refs/tags/v0.0.2"],
    ],
  ],
]) {
  test(`publication stops on failed ${description}`, async (t) => {
    const root = await fixture(t, "0.0.2")
    const command = await publication(t, root, state)
    await assert.rejects(command.run(), /Command failed/)
    assert.deepEqual(await command.writes(), writes)
  })
}

for (const [version, expected] of [
  ["0.0.2", "tag=v0.0.2\n"],
  ["0.0.1", ""],
]) {
  test(`release CLI emits the correct job output for ${version}`, async (t) => {
    const root = await fixture(t, version)
    await copyFile(join(repositoryRoot, "scripts/release.mjs"), join(root, "scripts/release.mjs"))
    await symlink(join(repositoryRoot, "node_modules"), join(root, "node_modules"), "dir")
    const command = await publication(t, root)
    const output = join(root, "output")
    await writeFile(output, "")
    const result = spawnSync(process.execPath, [join(root, "scripts/release.mjs")], {
      cwd: join(root, "packages/viewer"),
      env: { ...command.env, GITHUB_OUTPUT: output },
      encoding: "utf8",
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(await readFile(output, "utf8"), expected)
  })
}

test("workflow uses changenote for version PRs before the existing deployment chain", async () => {
  const workflow = await readFile(join(repositoryRoot, ".github/workflows/release.yml"), "utf8")
  const publish = workflow.split("\n  publish:\n")[1]?.split(/\n {2}[\w-]+:\n/)[0]
  assert.ok(publish, "Publish must retain the repository publication job")
  assert.match(publish, /if: github.ref == 'refs\/heads\/main'/)
  assert.match(publish, /node-version: \^26\.15\.1/)
  assert.match(publish, /permissions:\n {6}contents: write\n {6}pull-requests: write/)
  assert.match(publish, /uses: changenote\/action\/setup@[a-f0-9]{40}/)
  assert.match(publish, /uses: changenote\/action\/manage-pr@[a-f0-9]{40}/)
  assert.match(publish, /cli-path: \$\{\{ steps\.changenote\.outputs\.cli-path \}\}/)
  assert.ok(publish.includes("base-branch: main"))
  assert.ok(publish.includes("run: node scripts/check-release-lock.mjs"))
  assert.match(publish, /commit-message: "chore\(release\): version repository"/)
  assert.match(publish, /pr-title: "chore\(release\): version repository"/)
  const release = publish.indexOf("run: npm run release\n")
  assert.ok(publish.indexOf("uses: changenote/action/setup@") < release)
  assert.ok(release < publish.indexOf("uses: changenote/action/manage-pr@"))
  assert.match(publish, /id: release/)
  assert.match(publish, /tag: \$\{\{ steps\.release\.outputs\.tag \}\}/)
  assert.doesNotMatch(
    workflow,
    /npm-publish:|publish-script:|npm publish|registry-url:|id-token:|release:diagram-viewer/,
  )
  assert.doesNotMatch(workflow, /prepare-release\.mjs|peter-evans\/create-pull-request@/)
  assert.ok(workflow.includes("if: needs.publish.outputs.tag != ''"))
  assert.ok(workflow.includes("uses: ./.github/workflows/container.yml"))
  assert.ok(workflow.includes("needs: [publish, container]"))
})

test("release workflow leaves tests and checks to CI", async () => {
  const workflow = await readFile(join(repositoryRoot, ".github/workflows/release.yml"), "utf8")
  assert.doesNotMatch(workflow, /npm test|npm run (?:ci|test|check|lint|typecheck)(?=[:\s]|$)/)
  const ci = await readFile(join(repositoryRoot, ".github/workflows/ci.yml"), "utf8")
  assert.match(ci, /run: npm run test:release/)
  assert.match(ci, /run: changenote status/)
  for (const yaml of [ci, workflow]) {
    const setup = yaml
      .split("\n      - ")
      .find((step) => step.startsWith("uses: changenote/action/setup@"))
    assert.ok(setup, "Install changenote before running release commands")
    assert.doesNotMatch(setup, /^\s+version:/m, "Use the default latest stable CLI")
  }
})

test("publication deploys its tag only after the GitHub release succeeds", async () => {
  const workflow = await readFile(join(repositoryRoot, ".github/workflows/release.yml"), "utf8")
  const deploy = workflow.split("\n  deploy:\n")[1]
  assert.ok(deploy, "Publish must call Deploy directly")
  assert.match(deploy, /^ {4}needs: \[publish, release\]$/m)
  assert.match(deploy, /^ {4}if: needs\.publish\.outputs\.tag != ''$/m)
  assert.match(deploy, /^ {4}permissions:\n {6}contents: read$/m)
  assert.match(deploy, /^ {4}uses: \.\/\.github\/workflows\/deploy\.yml$/m)
  assert.match(deploy, /^ {4}with:\n {6}tag: \$\{\{ needs\.publish\.outputs\.tag \}\}$/m)
  assert.match(deploy, /^ {4}secrets: inherit$/m)
  assert.doesNotMatch(deploy, /always\(\)|continue-on-error:/)
})

test("deployment accepts release tags and manual branches without automatic PR deployments", async () => {
  const deploy = await readFile(join(repositoryRoot, ".github/workflows/deploy.yml"), "utf8")
  assert.ok(
    deploy.includes(
      "  workflow_call:\n    inputs:\n      tag:\n        description: Git tag to deploy\n        required: true\n        type: string\n",
    ),
  )
  assert.ok(deploy.includes("  workflow_dispatch:\n"))
  assert.ok(deploy.includes('  push:\n    tags:\n      - "v*.*.*"\n'))
  const condition = deploy.match(/^ {4}if: (.+)$/m)?.[1]
  assert.equal(
    condition,
    "github.event_name == 'workflow_dispatch' || github.event_name == 'push' || github.ref == 'refs/heads/main'",
  )
  for (const [event, ref, expected] of [
    ["workflow_dispatch", "refs/heads/main", true],
    ["workflow_dispatch", "refs/heads/narumi/feat/deploy-test", true],
    ["workflow_dispatch", "refs/tags/v0.2.1", true],
    ["push", "refs/tags/v0.2.1", true],
    ["push", "refs/heads/main", true],
    ["pull_request", "refs/pull/123/merge", false],
  ]) {
    assert.equal(
      runInNewContext(condition, { github: { event_name: event, ref } }),
      expected,
      `${event} from ${ref}`,
    )
  }
  assert.match(
    deploy,
    /ref: \$\{\{ inputs\.tag && format\('refs\/tags\/\{0\}', inputs\.tag\) \|\| github\.sha \}\}/,
  )
  assert.ok(deploy.includes("persist-credentials: false"))
  assert.ok(deploy.includes("concurrency:\n  group: deploy\n  cancel-in-progress: false\n"))
  assert.doesNotMatch(deploy, /branches:|pull_request(?:_target)?:/)
})

test("deployment image identifies the checked-out tag instead of a newer triggering commit", async (t) => {
  const root = await fixture(t)
  const taggedSha = git(root, "rev-parse", "HEAD")
  git(root, "tag", "v0.0.1")
  git(root, "commit", "--quiet", "--allow-empty", "-m", "test: advance main beyond release")
  const triggeringSha = git(root, "rev-parse", "HEAD")
  assert.notEqual(taggedSha, triggeringSha)
  git(root, "checkout", "--quiet", "--detach", "refs/tags/v0.0.1")

  const bin = join(root, "bin")
  const log = join(root, "docker.json")
  const output = join(root, "github-env")
  await mkdir(bin)
  await writeFile(output, "")
  await writeFile(
    join(bin, "docker"),
    `#!/usr/bin/env node
const { writeFileSync } = require("node:fs")
writeFileSync(process.env.DEPLOY_TEST_LOG, JSON.stringify(process.argv.slice(2)))
`,
  )
  await chmod(join(bin, "docker"), 0o700)

  const deploy = await readFile(join(repositoryRoot, ".github/workflows/deploy.yml"), "utf8")
  const build = deploy.match(/ {6}- name: Build image\n {8}run: \|\n((?: {10}.*\n)+)/)
  assert.ok(build, "Build image must derive and export the checked-out image")
  const result = spawnSync("bash", ["-euo", "pipefail", "-c", build[1].replace(/^ {10}/gm, "")], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      GITHUB_SHA: triggeringSha,
      GITHUB_ENV: output,
      DEPLOY_TEST_LOG: log,
    },
  })
  assert.equal(result.error, undefined)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(await json(log), ["build", "--pull", "--tag", `morsel:${taggedSha}`, "."])
  assert.equal(await readFile(output, "utf8"), `MORSEL_IMAGE=morsel:${taggedSha}\n`)
})
