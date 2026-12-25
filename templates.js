"use strict";

const RAW = "https://raw.githubusercontent.com/spaceninjaserver/";
const TEMPLATES = {
  client: {
    file: "Client Config.json",
    source: ["spaceninjaserver/warframe-dll", "https://github.com/spaceninjaserver/warframe-dll/blob/HEAD/owf_config.cpp"],
    notes: {
      fallback_languageVO: "only en and zh are supported from U39 onwards",
      fallback_graphicsDriver: "change it depending on your install requirements",
      fallback_windowMode: "-1 borderless window",
      server_host: "change it if needed",
      autologin: "if true, the game will automatically log in with the credentials below (email and hashed password)",
      auto_start_scripts: "you can find those sample scripts in OpenWF/Scripts",
    },
    values: {
      fallback_language: "en", fallback_languageVO: "en", language: "en", high_damage_numbers_patch: false, logout_on_request_failure: false,
      simulacrum_blacklisted: true, disable_firewall_prompt: true, fov_override: 90, auto_start_scripts: ["samples/Chat Commands.pluto"], client_http_logging: true,
    },
    // The bootstrapper writes Client Config.json from owfConfig::save(): keys in that order, types from owf_config.hpp, defaults from the fallbacks in load().
    async fetch() {
      const [cpp, hpp] = await Promise.all(["owf_config.cpp", "owf_config.hpp"].map((f) => getText(RAW + "warframe-dll/HEAD/" + f)));
      const types = Object.fromEntries([...hpp.matchAll(/inline\s+([\w:]+(?:<[^>]*>)?)\s+(\w+)\s*;/g)].map((m) => [m[2], m[1]]));
      const empty = (t) => (/string$/.test(t) ? "" : /^bool$/.test(t) ? false : /vector/.test(t) ? [] : 0);
      const save = cpp.indexOf("owfConfig::save");
      const defaults = Object.fromEntries([...cpp.slice(0, save).matchAll(/^\s*(\w+) = ("[^"\\]*"|true|false|-?\d+(?:\.\d+)?)f?;/gm)].map((m) => [m[1], JSON.parse(m[2])]));
      const keys = [...cpp.slice(save).matchAll(/config\.add\("(\w+)"/g)].map((m) => m[1]);
      if (!keys.length) throw new Error("no keys found");
      const ref = Object.fromEntries(keys.map((k) => [k, defaults[k] ?? empty(types[k])]));
      return { ref, text: JSON.stringify(ref, (k, v) => this.values[k] ?? v, 4) + "\n" };
    },
  },
  server: {
    file: "config.json",
    source: ["spaceninjaserver/SpaceNinjaServer", "https://github.com/spaceninjaserver/SpaceNinjaServer/blob/main/config-vanilla.json"],
    notes: {
      ircExecutable: "change this to the path of your IRC server executable if you want to run it from here",
      hubExecutable: "change this to the path of your Hub server executable if you want to run it from here",
      noHubDiscrimination: "if true, all hub servers will be treated as one, no matter the language, region, or platform",
      administratorNames: "gives you access to admin related features in WebUI",
      Player1: "change this to your actual username",
    },
    async fetch() {
      const text = await getText(RAW + "SpaceNinjaServer/main/config-vanilla.json");
      const names = ["Player1", "Player2", "Player3", "Player4"].map((n) => `    "${n}"`).join(",\n");
      return { ref: JSON.parse(text), text: text.replace('"administratorNames": []', `"administratorNames": [\n${names}\n  ]`) };
    },
  },
};

async function getText(url) {
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error(r.status);
  return r.text();
}

// Fetches the upstream config once. ref is what the checker compares against, text is the template with our notes at the end of their lines.
function loadTemplate(kind) {
  const t = TEMPLATES[kind];
  return (t.loading ??= t.fetch().then(({ ref, text }) => {
    for (const [key, note] of Object.entries(t.notes)) text = text.replace(new RegExp(`^\\s*"${key}"[:,].*`, "m"), (line) => `${line} // ${note}`);
    return Object.assign(t, { ref, text });
  }).catch((e) => { t.loading = null; throw e; }));
}

function stripComments(text) {
  let out = "", inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (inStr) {
      out += c;
      if (c === "\\") { out += n ?? ""; i++; }
      else if (c === '"') inStr = false;
    } else if (c === '"') { inStr = true; out += c; }
    else if (c === "/" && n === "/") { while (i < text.length && text[i] !== "\n") { out += " "; i++; } out += text[i] ?? ""; }
    else if (c === "/" && n === "*") { out += "  "; i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) { out += text[i] === "\n" ? "\n" : " "; i++; } out += "  "; i++; }
    else out += c;
  }
  return out;
}

function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

const kindOf = (v) => (v === null ? "null" : Array.isArray(v) ? "list" : typeof v === "object" ? "object" : typeof v === "string" ? "text" : typeof v === "boolean" ? "true/false" : "number");

function checkConfig(text, kind) {
  const results = [];
  const clean = stripComments(text.replace(/^﻿/, ""));
  let data;
  try {
    data = JSON.parse(clean);
  } catch (e) {
    let pos = +(e.message.match(/position (\d+)/) || [])[1];
    const lc = e.message.match(/line (\d+) column (\d+)/);
    let line, col;
    if (lc) { line = +lc[1]; col = +lc[2]; }
    else if (!isNaN(pos)) { const before = clean.slice(0, pos).split("\n"); line = before.length; col = before[before.length - 1].length + 1; }
    const hint = /escape/i.test(e.message) ? " Backslashes in paths must be doubled (<code>C:\\\\Users</code>), or use forward slashes (<code>C:/Users</code>)."
      : /,\s*[}\]]/.test(clean.slice(Math.max(0, pos - 40), pos + 2)) ? " There is probably a comma after the last entry." : "";
    results.push({ sev: "error", msg: `This file is not valid JSON${line ? ` (line ${line}, column ${col})` : ""}: ${e.message.replace(/^JSON\.parse: |\s*in JSON at.*$/g, "")}.${hint}` });
    return results;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return [{ sev: "error", msg: "The file must contain a single { … } object." }];
  const tpl = TEMPLATES[kind].ref;
  if (!tpl) return [{ sev: "info", msg: "The current templates could not be loaded from GitHub, so only the JSON syntax was checked." }];
  const walk = (val, ref, path) => {
    for (const k of Object.keys(val)) {
      const p = path ? path + "." + k : k;
      if (!(k in ref)) {
        if (Object.keys(ref).includes("*")) continue;
        const close = Object.keys(ref).filter((r) => r !== "*").map((r) => [r, distance(r.toLowerCase(), k.toLowerCase())]).sort((x, y) => x[1] - y[1]).find(([, d]) => d <= 2)?.[0];
        results.push({ sev: "warning", msg: `<code>${esc(p)}</code> is not a known setting${close ? `. Did you mean <code>${esc(close)}</code>?` : ". It will most likely be ignored."}` });
        continue;
      }
      const a = kindOf(val[k]), b = kindOf(ref[k]);
      if (a !== b && a !== "null" && b !== "null") results.push({ sev: "warning", msg: `<code>${esc(p)}</code> should be ${b === "list" || b === "object" ? "a " + b : b}, but it is ${a === "list" || a === "object" ? "a " + a : a}.` });
      else if (b === "object" && a === "object") walk(val[k], ref[k], p);
    }
  };
  walk(data, tpl, "");
  if (kind === "client" && typeof data.server_host === "string" && !data.server_host.trim()) results.push({ sev: "error", msg: "<code>server_host</code> is empty. Use <code>127.0.0.1</code> for a server on your computer." });
  if (kind === "client" && data.http_port !== undefined && Number(data.http_port) !== 80) results.push({ sev: "info", msg: "<code>http_port</code> is not 80. It must match <code>httpPort</code> in the server's config.json." });
  if (kind === "server" && data.httpPort !== undefined && Number(data.httpPort) !== 80) results.push({ sev: "info", msg: "<code>httpPort</code> is not 80. It must match <code>http_port</code> in each client's Client Config.json." });
  return results;
}

function detectKind(name, text) {
  if (/client/i.test(name)) return "client";
  const keys = [...stripComments(text).matchAll(/["']?([A-Za-z_][\w*]*)["']?\s*:/g)].map((m) => m[1]);
  const known = (k) => { const set = new Set(), add = (o) => { for (const [x, v] of Object.entries(o || {})) { set.add(x); if (v && typeof v === "object" && !Array.isArray(v)) add(v); } }; add(TEMPLATES[k].ref); return set; };
  const c = keys.filter((x) => known("client").has(x)).length, sv = keys.filter((x) => known("server").has(x)).length;
  if (c === sv) return /^config\b/i.test(name) ? "server" : null;
  return c > sv ? "client" : "server";
}

function configChecker(el) {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json,text/plain", hidden: true });
  const zone = document.createElement("div");
  zone.className = "dropzone";
  zone.tabIndex = 0;
  zone.innerHTML = `<strong>Drop your <code>Client Config.json</code> or <code>config.json</code> here</strong>`;
  const out = document.createElement("div");
  out.className = "check-out";
  const run = async (file) => {
    if (!file) return;
    const text = await file.text();
    await Promise.allSettled([loadTemplate("client"), loadTemplate("server")]);
    const kind = detectKind(file.name, text);
    const res = checkConfig(text, kind || "client").filter((r) => kind || r.sev === "error");
    const what = kind ? TEMPLATES[kind].file + (kind === "client" ? " (bootstrapper)" : " (SpaceNinjaServer)") : "unknown config type";
    const counts = (s) => res.filter((r) => r.sev === s).length;
    const e = counts("error"), w = counts("warning");
    const head = e ? `${e} error${e > 1 ? "s" : ""} found` : w ? `Valid JSON, ${w} warning${w > 1 ? "s" : ""}` : TEMPLATES[kind]?.ref ? "Looks good" : "Valid JSON, settings not checked";
    out.innerHTML = `<div class="check-head ${e ? "error" : w ? "warning" : "ok"}">${esc(file.name)}: ${head}<span class="detected">Detected as ${esc(what)}</span></div>` +
      res.map((r) => `<div class="check-row ${r.sev}"><span class="sev">${{ error: "Error", warning: "Warning", info: "Note" }[r.sev]}</span><span>${r.msg}</span></div>`).join("");
  };
  zone.onclick = () => input.click();
  zone.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } };
  input.onchange = () => { run(input.files[0]); input.value = ""; };
  zone.ondragover = (e) => { e.preventDefault(); zone.classList.add("over"); };
  zone.ondragleave = () => zone.classList.remove("over");
  zone.ondrop = (e) => { e.preventDefault(); zone.classList.remove("over"); run(e.dataTransfer.files[0]); };
  el.append(zone, input, out);
}

async function templateBlock(el, kind) {
  el.innerHTML = '<p class="status"><span class="spinner"></span>Loading the current template…</p>';
  let t;
  try { t = await loadTemplate(kind); } catch {
    t = TEMPLATES[kind];
    el.innerHTML = `<p class="warn">Could not load the current template. See <a href="${t.source[1]}" target="_blank" rel="noopener">${esc(t.source[0])}</a>.</p>`;
    return;
  }
  el.innerHTML = `<details class="tpl"><summary>Show ${esc(t.file)}</summary><pre><code></code></pre></details>
    <div class="tpl-actions"><button type="button" class="btn" data-a="copy">Copy</button><button type="button" class="btn" data-a="dl">Download ${esc(t.file)}</button></div>
    <p class="muted small">Generated live from <a href="${t.source[1]}" target="_blank" rel="noopener">${esc(t.source[0])}</a>.</p>`;
  el.querySelector("pre code").textContent = t.text;
  el.querySelector('[data-a="copy"]').onclick = async (e) => {
    try { await navigator.clipboard.writeText(t.text); e.target.textContent = "Copied"; } catch { e.target.textContent = "Select it manually"; }
    setTimeout(() => (e.target.textContent = "Copy"), 1400);
  };
  el.querySelector('[data-a="dl"]').onclick = () => {
    const url = URL.createObjectURL(new Blob([t.text], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: t.file }).click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
}
