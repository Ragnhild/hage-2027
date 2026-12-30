import { mkdir, copyFile } from "node:fs/promises";

await mkdir("dist", { recursive: true });
for (const file of ["index.html", "styles.css", "app.js", "diary.js", "content.js", "archive.js", "photo-upload.js", "archive-download.js", "timeline.js", "timeline-model.js", "weather.js", "weather-data.js", "harvest-model.js", "leaf.svg", "staticwebapp.config.json"]) {
  await copyFile(file, `dist/${file}`);
}
console.log("Static site built in dist.");
