// Song lists in one headless Chrome tab: the list's Edit (rename, drag, copy, delete), the Lists sheet, files.
// Run: node test/liststest.mjs [app folder]   (needs Node 22+, Python and Chrome)
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { connect, sleep } from "./cdp.mjs";

const ROOT = process.argv[2] || fileURLToPath(new URL("..", import.meta.url));
const PORT = 8125, DBG = 9335;
const URL_ = `http://localhost:${PORT}/`;

const server = spawn("python", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless=new", `--remote-debugging-port=${DBG}`, `--user-data-dir=${process.env.TEMP}/sc-chrome-${Date.now()}`,
  "--autoplay-policy=no-user-gesture-required", "--window-size=390,844", "about:blank",
], { stdio: "ignore" });

let failed = 0;
const check = (ok, what, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${what}${detail ? ": " + detail : ""}`); if (!ok) failed++; };

try {
  await sleep(2500);
  const cdp = await connect(DBG);
  const T = await cdp.tab(URL_, true);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, T.sessionId);
  // A phone from before lists: one set list saved as "setlist".
  const old = { title: "Gig", songs: ["A", "B", "C", "D"].map((name, i) => ({ name, bpm: 100 + i, beats: 4 })) };
  await T.eval(`localStorage.setItem("sc.settings", JSON.stringify({mode:"practice", volume:80})); localStorage.setItem("sc.setlist", ${JSON.stringify(JSON.stringify(old))}); localStorage.setItem("sc.current", "1"); true`);
  await T.go(URL_);
  const js = (code) => T.eval(code);
  const click = (id) => js(`document.getElementById(${JSON.stringify(id)}).click(); true`);
  const text = (id) => js(`document.getElementById(${JSON.stringify(id)}).textContent`);
  const lists = () => js(`JSON.parse(localStorage.getItem("sc.lists"))`);
  const names = async (i) => (await lists())[i].songs.map((s) => s.name).join(" ");
  const rows = () => js(`[...document.querySelectorAll("#list li")].map((li) => li.querySelector("input")?.value ?? li.querySelector(".name").textContent).join(" ")`);
  const isOpen = (id) => js(`document.getElementById(${JSON.stringify(id)}).open`);
  // window.answer: what prompt() and confirm() give back
  await js(`window.prompt = () => window.answer; window.confirm = () => window.answer !== false; true`);
  // the share sheet: keep the file it was given
  await js(`navigator.canShare = () => true; navigator.share = async ({ files }) => { window.shared = { name: files[0].name, text: await files[0].text() }; }; true`);
  const openFile = (name, data) => js(`(() => { const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(JSON.stringify(data))}], ${JSON.stringify(name)})); const f = document.getElementById("file"); f.files = dt.files; f.dispatchEvent(new Event("change")); return true; })()`);

  // ---- 1. the old set list becomes the first list
  check(JSON.stringify((await lists()).map((l) => l.title)) === '["Gig"]' && (await names(0)) === "A B C D", "the old set list is the first list", JSON.stringify(await lists()));
  check((await text("listName")) === "Gig" && (await text("pName")) === "B", "the list has its name; the current song stays");

  // ---- 2. List tab, the list name → ⋯ → Move, copy, delete songs: rename a song
  check(await js(`document.getElementById("listBtn").offsetParent !== null && document.getElementById("add").offsetParent !== null && document.getElementById("fab").offsetParent === null`), "out of Edit: the list name on top, + Add song at the end, no ✎");
  await click("listBtn"); await js(`document.querySelectorAll("#lists li .more")[0].click(); true`); await click("editSongs");
  check(await js(`document.body.classList.contains("listedit") && !document.getElementById("listMenu").open && !document.getElementById("listsSheet").open && document.getElementById("pPlay").offsetParent !== null && document.getElementById("add").offsetParent === null`), "⋯ → Move, copy, delete songs: the list's Edit, the play row stays");
  check(await js(`document.getElementById("copySongs").disabled && document.getElementById("delSongs").disabled && document.getElementById("editDone").offsetParent !== null`), "Copy and Delete wait for ticked songs; ✓ Done at the bottom");
  await js(`{ const i = document.querySelectorAll("#list li input")[2]; i.value = "  C new  "; i.dispatchEvent(new Event("change")); } true`);
  check((await names(0)) === "A B C new D", "a name typed is saved at once", await names(0));
  await js(`{ const i = document.querySelectorAll("#list li input")[0]; i.value = " "; i.dispatchEvent(new Event("change")); } true`);
  check((await names(0)) === "A B C new D" && (await rows()) === "A B C new D", "a song needs a name", `${await names(0)} / ${await rows()} / ${await text("toast")}`);

  // ---- 3. drag ☰ to move a song
  const drag = (from, toRow, below = false) => js(`(() => {
    const ev = (type, y, el = document) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, clientY: y, pointerId: 1 }));
    const li = document.querySelectorAll("#list li"), r = li[${from}].getBoundingClientRect(), t = li[${toRow}].getBoundingClientRect();
    const y0 = r.top + r.height / 2, y1 = ${below} ? t.bottom - 4 : t.top + 4;
    ev("pointerdown", y0, li[${from}].querySelector(".grip"));
    ev("pointermove", (y0 + y1) / 2); ev("pointermove", y1);
    const line = document.querySelector("#list .dropabove, #list .dropbelow")?.className || "";
    ev("pointerup", y1);
    return line;
  })()`);
  const line = await drag(3, 0);
  check((await names(0)) === "D A B C new" && line.includes("dropabove"), "drag the last song to the top", `${await names(0)} (${line})`);
  await drag(0, 3, true);
  check((await names(0)) === "A B C new D", "drag the first song to the end", await names(0));
  await drag(1, 1);
  check((await names(0)) === "A B C new D", "a drop on its own place moves nothing", await names(0));

  // ---- 4. tick songs, copy them to a new list
  const tick = (i) => js(`document.querySelectorAll("#list li .tick")[${i}].click(); true`);
  await tick(0); await tick(2);
  check((await text("copySongs")) === "⧉ Copy to… (2)" && (await text("delSongs")) === "🗑 Delete (2)", "the buttons count the ticked songs");
  await click("copySongs");
  check((await isOpen("copySheet")) && (await text("copyTitle")) === "Copy 2 songs to" && (await js(`document.querySelector("#copyTargets").textContent`)) === "+ New list", "Copy to offers a new list when there is no other");
  await js(`window.answer = "Practice"; document.querySelector("#copyTargets li").click(); true`);
  check(!(await isOpen("copySheet")) && (await names(1)) === "A C new" && (await lists())[1].title === "Practice", "the copies go to the new list, in list order", await names(1));
  check((await text("copySongs")) === "⧉ Copy to…" && (await text("listName")) === "Gig", "the ticks clear; the list stays the same");

  // ---- 5. delete ticked songs; the current song stays current
  await tick(0); await tick(1);
  await js(`window.answer = false; true`); await click("delSongs");
  check((await names(0)) === "A B C new D", "Delete asks first");
  await js(`window.answer = true; true`); await click("delSongs");
  check((await names(0)) === "C new D", "Delete takes the ticked songs out", await names(0));
  check((await names(1)) === "A C new", "a copy is its own song: the other list keeps it", await names(1));
  await click("editDone");
  check(!(await js(`document.body.classList.contains("listedit")`)) && (await text("pName")) === "C new", "Done goes back; the current song went, the next one that stays is current", await text("pName"));

  // ---- 6. the Lists sheet (List tab, the list name): switch, new, copy, rename, delete; a tap outside closes it
  await click("listBtn");
  check((await isOpen("listsSheet")) && (await js(`[...document.querySelectorAll("#lists li")].map((li) => li.className + ":" + li.querySelector(".name").textContent + ":" + li.querySelector(".meta").textContent).join(" | ")`)) === "on:Gig:2 songs | :Practice:2 songs", "Lists shows each list, the picked one in orange");
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 200, y: 40, button: "left", clickCount: 1 }, T.sessionId);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 200, y: 40, button: "left", clickCount: 1 }, T.sessionId);
  check(!(await isOpen("listsSheet")), "a tap outside the sheet closes it");
  await click("listBtn");
  await js(`document.querySelectorAll("#lists li")[1].click(); true`);
  check(!(await isOpen("listsSheet")) && (await text("listName")) === "Practice" && (await text("pName")) === "A" && (await text("pos")) === "1 / 2", "tap a list: it plays from its first song");
  await click("listBtn");
  const menu = (i) => js(`document.querySelectorAll("#lists li .more")[${i}].click(); true`);
  await menu(0);
  check((await isOpen("listMenu")) && (await text("menuTitle")) === "Gig", "⋯ opens the list's menu");
  await click("copyList");
  check(JSON.stringify((await lists()).map((l) => l.title)) === '["Gig","Practice","Gig copy"]' && (await names(2)) === "C new D", "Copy list adds a copy at the end");
  await menu(2);
  await js(`window.answer = "Gig 2"; true`); await click("renameList");
  check((await lists())[2].title === "Gig 2" && (await text("menuTitle")) === "Gig 2", "Rename");
  await js(`window.answer = true; true`); await click("deleteList");
  check(JSON.stringify((await lists()).map((l) => l.title)) === '["Gig","Practice"]' && (await text("listName")) === "Practice", "Delete list; the picked list stays");
  await js(`window.answer = "Empty"; true`); await click("newList");
  check((await text("listName")) === "Empty" && !(await js(`document.getElementById("noSongs").hidden`)) && (await js(`document.getElementById("prow").hidden && document.getElementById("add").offsetParent !== null`)), "+ New list: an empty list, picked, with + Song to fill it");

  // ---- 7. files: share one list, back up all, open both
  await click("listBtn"); await menu(0);
  await js(`window.shared = null; document.getElementById("shareList").click(); true`); await sleep(200);
  const one = await js(`window.shared`);
  check(one && one.name === "Gig.json" && JSON.stringify(JSON.parse(one.text)) === JSON.stringify({ title: "Gig", songs: (await lists())[0].songs }), "Share list sends a file with the one list", one && one.name);
  await js(`document.getElementById("listMenu").close(); true`);
  await js(`window.shared = null; document.getElementById("backup").click(); true`); await sleep(200);
  const all = await js(`window.shared`);
  check(all && /^stage-click-backup-\d{4}-\d\d-\d\d\.json$/.test(all.name) && JSON.stringify(JSON.parse(all.text).lists) === JSON.stringify(await lists()), "Back up sends one file with every list", all && all.name);
  await js(`document.getElementById("listsSheet").close(); true`);
  await openFile("Band songs.json", { songs: [{ name: "X", bpm: 90, beats: 3 }] });
  await sleep(200);
  check((await lists()).length === 4 && (await text("listName")) === "Band songs" && (await text("pName")) === "X", "Open file: a list with no title is named after the file, and picked");
  await js(`window.answer = true; true`);
  await openFile("backup.json", { lists: [{ title: "Gig", songs: [{ name: "Y", bpm: 80, beats: 4 }] }, { title: "Other", songs: [{ name: "Z", bpm: 80, beats: 4 }] }] });
  await sleep(200);
  check(JSON.stringify((await lists()).map((l) => l.title)) === '["Gig","Practice","Empty","Band songs","Other"]' && (await names(0)) === "Y", "Open a backup: a list with the same name is replaced, the others added", JSON.stringify((await lists()).map((l) => l.title)));
  await openFile("bad.json", { lists: [{ title: "Bad", songs: [{ name: "No bpm", beats: 4 }] }] });
  await sleep(200);
  check((await text("toast")).startsWith("This file can't be used.\nList 1: ") && (await lists()).length === 5, "a wrong file says what is wrong, and changes nothing", await text("toast"));

  // ---- 8. Stage plays the picked list
  await click("toStage");
  check((await text("title")) === "Z" && (await text("next1")) === "Last song", "Stage plays the picked list", await text("title"));

  check((await js(`JSON.parse(localStorage.getItem("sc.log") || "[]").filter((l) => l.includes("error")).join(" / ")`)) === "", "no errors in the log");
} catch (e) {
  console.log("FAIL", e.message); failed++;
} finally {
  chrome.kill(); server.kill();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
