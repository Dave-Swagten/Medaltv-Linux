// Lists, by name, every recorder.js patch that no longer finds its place in Medal's code, as a Markdown list
// (nothing when all of them do).
// The Medal update check (.github/workflows/medal-update.yml) puts it in the issue it opens.
//   MEDAL_ASAR=<folder with Medal's _app.asar extracted> node .github/scripts/medal-patches.js
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const r = require("../../recorder.js");

const asar = process.env.MEDAL_ASAR;
const broken = [];
const read = file => {
    const at = path.join(asar, file);
    return existsSync(at) ? readFileSync(at, "utf8") : null;
};

const main = read("main.min.js");
if (main === null) broken.push("`main.min.js` is gone, so the recorder isn't patched at all");
else for (const name of r.patchRecorder(main).failed) broken.push(`\`main.min.js\`: ${name}`);

for (const [file, list] of Object.entries(r.UI_PATCHES)) {
    const code = read(file);
    if (code === null) { broken.push(`\`${file}\` is gone (${list.map(([name]) => name).join(", ")})`); continue; }
    for (const [name, find, replace] of list) {
        const fixed = typeof find === "function" ? find(code) : code.replace(find, replace);
        if (fixed === code) broken.push(`\`${file}\`: ${name}`);
    }
}

if (broken.length) console.log(broken.map(b => `- ${b}`).join("\n"));
