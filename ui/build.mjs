import {copyFileSync, mkdirSync, rmSync} from "node:fs"
import {execFileSync} from "node:child_process"
import {fileURLToPath} from "node:url"
import {join} from "node:path"

const uiRoot = fileURLToPath(new URL(".", import.meta.url))
process.chdir(uiRoot)
const distDir = fileURLToPath(new URL("./dist", import.meta.url))
rmSync(distDir, {recursive: true, force: true})
mkdirSync(distDir, {recursive: true})
execFileSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "-i", "./style.css", "-o", join(distDir, "style.css"), "--minify"], {stdio: "inherit"})
execFileSync(process.execPath, [
  "node_modules/esbuild/bin/esbuild",
  "main.tsx",
  "--bundle",
  "--jsx=automatic",
  "--loader:.woff2=dataurl",
  "--minify",
  "--define:process.env.NODE_ENV=\"production\"",
  `--outfile=${join(distDir, "app.js")}`,
], {stdio: "inherit"})
copyFileSync("index.html", join(distDir, "index.html"))
