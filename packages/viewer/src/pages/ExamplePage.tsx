import { Badge } from "@radix-ui/themes"
import { DocumentPage } from "./DocumentPage"
import kyoto from "./example.md?raw"
import calculator from "./screening.html?raw"
import schedule from "./screening.md?raw"

function bundledExample(search: string) {
  const params = new URLSearchParams(search)
  if (params.get("format") === "html") {
    return { content: calculator, filename: "screening.html", format: "html" as const }
  }
  if (params.get("story") === "kyoto") {
    return { content: kyoto, filename: "morsel-example.md" }
  }
  return { content: schedule, filename: "screening.md", lang: "zh-Hant" }
}

export function ExamplePage({ search }: { search: string }) {
  const example = bundledExample(search)
  return (
    <DocumentPage
      key={example.filename}
      {...example}
      badges={<Badge color="gray">Bundled example · no share views used</Badge>}
    />
  )
}
