// A flat tree so the machine can make the first commit with Git plumbing.
// Nothing needs a package manager, a CDN or an internet connection.
export const sampleFiles = {
  "README.md": `# Daylight

A pocket daylight planner for walkers. Open index.html in a browser.
Use node --test to check the time calculations. No packages to install.
All times are local, in 24-hour notation.
`,
  "daylight.js": `function minutes(time) {
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}

function duration(sunrise, sunset) {
  return minutes(sunset) - minutes(sunrise);
}

function format(total) {
  const hours = Math.round(total / 60);
  return hours + "h " + (total % 60) + "m";
}

if (typeof module !== "undefined") module.exports = { duration, format };
`,
  "daylight.test.js": `const { test } = require("node:test");
const assert = require("node:assert/strict");
const { duration, format } = require("./daylight");

test("counts the minutes between sunrise and sunset", () => {
  assert.equal(duration("06:28", "19:12"), 764);
});

test("shows whole hours and the remaining minutes", () => {
  assert.equal(format(764), "12h 44m");
});
`,
  "index.html": `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Daylight · Walk planner</title>
<link rel="stylesheet" href="style.css">
<main>
  <header>DAYLIGHT <span>01 / WALK PLANNER</span></header>
  <svg viewBox="0 0 360 160" aria-hidden="true">
    <path d="M25 140 A155 132 0 0 1 335 140" fill="none" stroke="#fff9" stroke-dasharray="3 5"/>
    <circle cx="180" cy="84" r="52" fill="#ffefae"/>
    <path d="M0 128 Q90 48 200 118 T360 97 V160 H0" fill="#955669"/>
    <path d="M0 108 Q70 158 216 110 T360 121 V160 H0" fill="#482e51"/>
    <path d="M0 134 Q110 107 204 138 T360 131 V160 H0" fill="#241f3a"/>
  </svg>
  <section>
    <p>Time in the sun</p>
    <output id="length" aria-live="polite"></output>
    <form>
      <label>Sunrise<input type="time" id="rise" value="06:28" required></label>
      <label>Sunset<input type="time" id="set" value="19:12" required></label>
    </form>
  </section>
</main>
<script src="daylight.js"></script>
<script>
  const form = document.querySelector("form");
  function update() {
    const total = duration(form.rise.value, form.set.value);
    document.querySelector("#length").textContent =
      form.checkValidity() && total > 0 ? format(total) : "Check the times";
  }
  form.addEventListener("input", update);
  update();
</script>
</html>
`,
  "style.css": `* { box-sizing: border-box }
body {
  margin: 0; min-height: 100svh; display: grid; place-items: center;
  font: 16px system-ui; background: #f7eee2; color: #fff5dc;
}
main {
  width: min(390px, 94vw); overflow: hidden; border-radius: 28px;
  background: linear-gradient(#ac5876, #ffae72 45%, #ffe1a0);
  box-shadow: 0 18px 45px #4c224126;
}
header, form { display: flex; justify-content: space-between; gap: 8px }
header { padding: 26px; font-size: 11px; letter-spacing: 2px }
svg { display: block; width: 100% }
section { padding: 16px 26px 30px; background: #241f3a }
p { margin: 0; color: #ffc19c }
output { display: block; font-size: 42px; margin: 0 0 24px }
label { min-width: 0; font-size: 13px }
input {
  display: block; width: 100%; padding: 10px; margin-top: 6px; color-scheme: dark;
  background: #39324f; color: inherit; border: 0; border-radius: 10px; font: 16px system-ui;
}
`,
};
