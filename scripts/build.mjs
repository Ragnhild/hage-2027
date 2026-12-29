import { mkdir, copyFile } from "node:fs/promises";

await mkdir("dist", { recursive: true });
for (const file of ["index.html", "styles.css", "app.js", "diary.js", "content.js", "leaf.svg", "staticwebapp.config.json"]) {
  await copyFile(file, `dist/${file}`);
}
console.log("Static site built in dist.");
