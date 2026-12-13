import { glob, readFile } from "node:fs/promises"
import { dirname, sep } from "node:path"

const manifest = JSON.parse(await readFile("package.json", "utf8"))
const lock = JSON.parse(await readFile("package-lock.json", "utf8"))

// changenote refreshes the lockfile with npm. Reject existing drift before it can be rewritten.
if (lock.name !== manifest.name || lock.version !== manifest.version) {
  throw new Error("package-lock.json must describe the repository root.")
}

function checkPackage(path, pkg) {
  const entry = lock.packages?.[path]
  const label = path || "the repository root"
  if (entry?.name !== pkg.name || entry?.version !== pkg.version) {
    throw new Error(`package-lock.json must match ${label} name and version.`)
  }
  for (const type of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    for (const [name, range] of Object.entries(pkg[type] ?? {})) {
      if (entry[type]?.[name] !== range) {
        throw new Error(`package-lock.json must match ${label} ${type}.${name}.`)
      }
    }
  }
}

checkPackage("", manifest)
for await (const path of glob(manifest.workspaces.map((pattern) => `${pattern}/package.json`))) {
  checkPackage(dirname(path).split(sep).join("/"), JSON.parse(await readFile(path, "utf8")))
}
