const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const root = process.env.PAGEFOLIO_EXTENSION || path.resolve(__dirname, "../extension");
const manifest = require(path.resolve(root, "manifest.json"));
const { version } = manifest;

async function checkExtensionFiles() {
  assert.equal(version, require("../package.json").version);
  const files = [
    manifest.background.service_worker, manifest.side_panel.default_path, manifest.options_ui.page,
    "icons.js", "theme.css", ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon),
  ];
  for (const file of new Set(files)) {
    const info = await fs.stat(path.join(root, file));
    assert.ok(info.isFile() && info.size > 0, `Missing or empty extension file: ${file}`);
  }
}
const address = "https://pagefolio.test/article";
const chatId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
async function testUpdates(context, page) {
  const endpoint = "https://api.github.com/repos/iSanae233/Pagefolio/releases/latest";
  const zip = Buffer.from("Pagefolio test archive");
  const digest = require("node:crypto").createHash("sha256").update(zip).digest("hex");
  const latest = {
    tag_name:"v1.10.0", draft:false, prerelease:false, html_url:"https://example.org/",
    assets:[{name:"Pagefolio-v1.10.0.zip", state:"uploaded", digest:"sha256:" + digest}],
  };
  let response = {status:404};
  let requests = 0;
  await context.route("https://api.github.com/**", async route => {
    ++requests;
    const request = route.request();
    assert.equal(request.url(),endpoint);
    assert.equal(request.method(),"GET");
    assert.equal(request.headers().referer,undefined);
    assert.equal(request.headers().cookie,undefined);
    if (response.offline) return route.abort("internetdisconnected");
    await route.fulfill({...response,headers:{"access-control-allow-origin":"*"}});
  });
  const check = page.locator("#check-updates");
  const auto = page.locator("#auto-check");
  const status = page.locator("#update-status");
  await page.evaluate(()=>localStorage.setItem("connectorVersion","1.1.0"));
  await page.reload();
  await page.locator("#connector-version").filter({hasText:/^1\.1\.0 · Legacy compatibility mode/}).waitFor();
  await status.filter({hasText:"Installed version"}).waitFor();
  assert.equal(await auto.isChecked(),false);
  assert.equal(requests,0);
  assert.equal(await page.locator(".version").textContent(),"v"+version);
  await auto.check();
  await status.filter({hasText:"No public release"}).waitFor();
  await page.reload();
  await status.filter({hasText:"No public release"}).waitFor();
  assert.equal(requests,1);
  response = {json:{...latest,tag_name:"v"+version}};
  await check.click();
  await status.filter({hasText:"No newer release"}).waitFor();
  assert.equal(await page.locator("#release").isVisible(),false);
  response = {json:latest};
  await page.evaluate(async()=>{
    const {checkUpdates, availableUpdate}=await import("/updates.js");
    const {supportsConnector}=await import("/native.js");
    const {releaseCheck}=await chrome.storage.local.get("releaseCheck");
    releaseCheck.checkedAt-=86400001;
    await chrome.storage.local.set({releaseCheck});
    await Promise.all([checkUpdates(),checkUpdates()]);
    if(availableUpdate({version:"1.1.9"}) || availableUpdate({version:"1.10.0/evil"}) ||
      !supportsConnector({version:"1.2.0"}) || !supportsConnector({version:"1.4.0",protocolVersion:1}) ||
      supportsConnector({version:"1.1.0",protocolVersion:2}) || supportsConnector({version:"0.9.0"})) throw new Error("Version checks failed");
  });
  assert.equal(requests,3);
  await page.goto("https://pagefolio.test/panel.html");
  await page.locator("#settings.has-update").waitFor();
  assert.match(await page.locator("#settings").getAttribute("aria-label"),/1\.10\.0/);
  await page.locator("#settings").click();
  await page.waitForURL("**/settings.html#updates");
  const link = page.locator("#release-link");
  await link.waitFor();
  assert.equal(await link.getAttribute("href"),"https://github.com/iSanae233/Pagefolio/releases/tag/v1.10.0");
  assert.equal(requests,3);
  const choose = buffer => page.locator("#archive-file").setInputFiles({name:"archive.zip",mimeType:"application/zip",buffer});
  await choose(Buffer.from("different file"));
  await page.getByText(/Do not install/).waitFor();
  await choose(zip);
  await page.getByText(/SHA-256 matches/).waitFor();
  await page.locator("#interface-language").selectOption("zh");
  await page.getByText(/SHA-256 与 GitHub/).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await page.locator("#interface-language").selectOption("en");
  for (const invalid of [{offline:true}, {status:503}, {json:{...latest,prerelease:true}}, {json:{...latest,tag_name:"v2.0.0-rc1"}}]) {
    response = invalid;
    await check.click();
    await status.filter({hasText:"Try again later"}).waitFor();
    assert.equal(await link.isVisible(),true);
  }
  response = {json:{...latest,assets:[]}};
  await check.click();
  await page.locator("#digest-unavailable").waitFor();
  assert.equal(await page.locator("#verify-zip").isVisible(),false);
  await auto.uncheck();
  await page.evaluate(()=>localStorage.setItem("connectorVersion","0.9.0"));
  await page.reload();
  await page.locator("#connection-result").filter({hasText:"Incompatible connector"}).waitFor();
  assert.equal(await page.locator("#choose-storage").isDisabled(),true);
  assert.equal(await auto.isChecked(),false);
  await page.evaluate(async()=>{
    await chrome.storage.local.set({releaseCheck:null});
    await (await import("/updates.js")).checkUpdates();
  });
  assert.equal(requests,8);
  console.log("Chrome: update opt-in, caching, release checks and local ZIP verification passed.");
}

async function checkLayout(page) {
  const shot = async name => {
    if(process.env.UI_SHOTS) await page.screenshot({animations:"disabled",path:path.join(process.env.UI_SHOTS,name+".png")});
    const overflow = await page.evaluate(()=> {
      const nodes = document.querySelectorAll("main, button, select, input, summary");
      return [...nodes].flatMap(node=>{
        const {left,right,width}=node.getBoundingClientRect();
        return width && (left < 0 || right > innerWidth || (node.tagName==="MAIN" && node.scrollWidth>innerWidth))
          ? [{node:node.id || node.className,left,right,width,scrollWidth:node.scrollWidth}] : [];
      });
    });
    assert.deepEqual(overflow,[],name+" has controls outside the viewport: "+JSON.stringify(overflow));
  };
  await page.setViewportSize({width:340,height:720});
  for (const lang of ["zh","en"]) {
    for (const theme of ["dark","light"]) {
      await page.evaluate(({lang,theme})=>window.pagefolioTestStorage({
        interfaceLanguage:{newValue:lang},theme:{newValue:theme},
      }),{lang,theme});
      const rows=page.locator("#source-list > li");
      assert.equal(await rows.count(),5);
      const first=await rows.first().boundingBox();
      const fourth=await rows.nth(3).boundingBox();
      assert.ok(first.y<=220 && fourth.y+fourth.height<=720,JSON.stringify({first,fourth}));
      await page.mouse.move(0,0);
      await shot(lang+"-"+theme+"-sources");
      await page.locator("#change-destination").click();
      assert.ok(await page.locator("#project").isVisible());
      assert.ok(await page.locator("#chat").isVisible());
      await page.locator("#change-destination").click();
      assert.ok(await page.locator("#project").isHidden());
      await page.locator("#overview-tab").click();
      const height=(await page.locator(".toolbar").boundingBox()).height;
      assert.ok(height<=100,"Toolbar height "+height);
      console.log(lang,theme,{first:first.y,fourth:fourth.y+fourth.height,height});
      await shot(lang+"-"+theme+"-overview");
      await page.locator("#outline-controls summary").click();
      await shot(lang+"-"+theme+"-directory");
      await page.locator("#collapse-sections").click();
      assert.equal(await page.locator("#sections details[open]").count(),0);
      await page.locator("#outline-controls summary").click();
      await page.locator("#expand-sections").click();
      assert.ok(await page.locator("#sections details[open]").count()>0);
      await page.locator("#sources-tab").click();
    }
  }
  await page.setViewportSize({width:400,height:820});
}

const snapshot = { url: address, title: "Reactive Contracts | Reactive Network Documentation", truncated: false, blocks: [
  { kind: "text", text: "This is a useful source for learning." },
  { kind: "heading", level: 2, id: "details", text: "Details" },
  { kind: "text", text: "The document describes a useful example." },
  { kind: "heading", level: 3, text: "Subscribe to an event" },
  { kind: "text", text: "Choose a network and a contract address. Filter the event stream by topic." },
  { kind: "heading", level: 2, text: "Cross-chain callbacks" },
  { kind: "text", text: "A callback delivers the event to the destination contract." },
  { kind: "heading", level: 2, text: "Review the execution" },
  { kind: "text", text: "Compare the two transaction receipts before saving your notes." },
] };

(async () => {
  await checkExtensionFiles();
  const browser = await chromium.launch({
    ...(process.env.CHROME_BINARY ? {executablePath:process.env.CHROME_BINARY} : {channel:"chrome"}),
    headless: true, chromiumSandbox: true, args: ["--disable-extensions"],
  });
  try {
    const context = await browser.newContext({viewport:{width:340,height:720}});
    await context.route("https://pagefolio.test/**", async route => {
      const url = new URL(route.request().url());
      const name = url.pathname.slice(1);
      if (name === "article") {
        return route.fulfill({contentType:"text/html",body:'<!doctype html><main><p>Public article.</p><details><summary>Visible label</summary><p>Collapsed example</p></details><h2 id="details">Details</h2><p>The document describes a useful example.</p></main>'});
      }
      assert.match(name, /^(?:[a-z0-9-]+\.(?:html|js|css)|vendor\/pdfjs\/pdf(?:\.worker)?\.min\.mjs|icons\/[0-9]+\.png)$/);
      return route.fulfill({ path:path.join(root,name), contentType: /\.m?js$/.test(name) ? "application/javascript" : undefined });
    });
    await context.addInitScript(({snapshot,chatId,address,version}) => {
      const handlers = () => ({ addListener() {} });
      const storageListeners=[];
      window.pagefolioTestStorage=(changes)=>storageListeners.forEach(fn=>fn(changes,"local"));
      const interval=window.setInterval.bind(window);
      window.setInterval=(fn,delay,...args)=>{
        if(delay===60000) window.pagefolioTestSourceTimer=fn;
        return interval(fn,delay,...args);
      };
      const prefs={provider:"claude",claudelastProject:"Legacy",claudelastChat:"legacy",interfaceLanguage:"en", summaryLanguage:"en", lastProject:"/work/example", lastChat:chatId, lastSummaryModel:"demo"};
      function response(action, args) {
        if(args.provider && args.provider !== "codex") throw new Error("Legacy provider must not be requested");
        const scope=localStorage.getItem("scope")||"account-A";
        if(localStorage.getItem("missingHost")) throw new Error("Native messaging host unavailable");
        if(action==="getCapabilities") return {version:localStorage.getItem("connectorVersion") || version,
          protocolVersion:localStorage.getItem("connectorVersion") ? undefined : 1,
          codexAvailable:!localStorage.getItem("codexMissing"),scope:scope==="unknown"?null:scope,readSession:true,summaryAvailable:scope!=="ineligible"&&localStorage.getItem("summaryEligible")!=="false",pdf:false,pdfText:true,snapshotDiff:!window.legacyTools,obsidianExport:!window.legacyTools,ocr:true};
        if(action==="listChats") return {threads:[{id:chatId,name:"Reactive Builder Camp · Notes",cwd:"/work/example"}],nextCursor:null};
        if(action==="listSummaryModels" && localStorage.getItem("noModels")) throw new Error("No models");
        if(action==="listSummaryModels") return {models:[{id:"demo",name:"Demo model"}],nextCursor:null};
        if(action==="listNativeSources") return {sources:[
          ...["a","b"].map(key=>({url:address,linkedSnapshotId:"web-"+key.repeat(32)+".txt"})),
          {url:"https://developer.chrome.com/docs/extensions",title:"Chrome Extensions — Build a side panel"},
          {url:"https://developer.mozilla.org/en-US/docs/Web",title:"MDN Web Docs"},
          {url:"https://www.w3.org/TR/WCAG22/",title:"Web Content Accessibility Guidelines (WCAG) 2.2"},
        ],nextCursor:null};
        if(action==="listProvidedSources") return {sources:[{url:"https://example.org/message",title:"Message only"}],nextCursor:null};
        if(action==="listImportedLinks") return {sources:[{url:"https://example.org/import",title:"Imported link"}],nextCursor:null};
        if(action==="saveSource") {
          window.saveCalls=(window.saveCalls||0)+1;
          return {attached:true,duplicate:true,snapshotId:"web-"+"a".repeat(32)+".txt"};
        }
        if(action==="listSources") {
          localStorage.setItem("sourceCalls",String(Number(localStorage.getItem("sourceCalls")||0)+1));
          return {sources:[{url:address,title: scope==="account-A"?"Account A source":"Account B source",snapshotId:"web-"+"a".repeat(32)+".txt",savedAt:"2026-01-01T00:00:00Z"},
            {url:address,title:"Not attached",snapshotId:"web-"+"c".repeat(32)+".txt",savedAt:"2024-01-01T00:00:00Z"},
            {url:address,title:"Earlier",snapshotId:"web-"+"b".repeat(32)+".txt",savedAt:"2025-11-01T00:00:00Z"}],nextCursor:null};
        }
        if(action==="compareSnapshots") return {lines:["-Old text","+Updated text"],truncated:false};
        if(action==="readSnapshot") return {kind:"page",text:"Saved summary preview",path:"example"};
        if(action==="readDocument") return {id:"doc-"+"a".repeat(64),title:"Sample document",kind:"pdf",sections:[{label:"Page 1",text:"Document test."}],attached:true};
        if(action==="listDocuments") return {documents:[{id:"doc-"+"a".repeat(64),title:"Sample document",kind:"pdf",savedAt:"2026-01-01T00:00:00Z"}],nextCursor:null};
        if(action==="summarize"){
          localStorage.setItem("summaryCalls",String(Number(localStorage.getItem("summaryCalls")||0)+1));
          return {model:"demo",overview:{lead:["A cached summary."],sections:[{title:"Details",level:2,points:["The document describes a useful example."],quotes:["The document describes a useful example."]}]}};
        }
        return {};
      }
      Object.assign(window.chrome,{
        windows:{getCurrent:async()=>({id:1})},
        tabs:{create:async({url})=>location.assign(url),query:async()=>[{id:8,url:address,status:"complete"}],onActivated:handlers(),onReplaced:handlers(),onUpdated:handlers()},
        scripting:{executeScript:async({func})=>[{documentId:"sample",result:func.name==="capturePage"?snapshot:null}]},
        runtime:{id:"fixture",getManifest:()=>({version}),getURL:name=>new URL(name,location.href).href,onMessage:handlers(),sendNativeMessage:async(_,args)=>({ok:true,data:response(args.action,args)}),
          connectNative:()=>{
            const listeners=[],disconnect=[];
            let uploadBytes = 0;
            return {onMessage:{addListener:fn=>listeners.push(fn)},onDisconnect:{addListener:fn=>disconnect.push(fn)},
              postMessage(args){
                if(args.action==="documentBegin"){window.upload=args;return;}
                if(args.action==="fileChunk"){uploadBytes+=atob(args.data).length;return;}
                if(args.action==="exportChatBegin"){window.exportFormat=args.format;return;}
                if(args.action==="exportChatLinks")return;
                const result = args.action==="fileCommit" ? {attached:true} :
                  args.action==="exportChatCommit" ? {snapshots:2,links:0} :
                  args.action==="readSessionBegin" ? {ready:true} : response(args.action,args);
                if (args.action==="fileCommit") window.uploadBytes=uploadBytes;
                queueMicrotask(()=>listeners.forEach(fn=>fn({ok:true,data:result})));
              },
              disconnect(){disconnect.forEach(fn=>fn());}};
          },
        },
        storage:{local:{get:async()=>({...prefs,...JSON.parse(localStorage.getItem("prefs")||"{}")}),set:async(value)=>{
          localStorage.setItem("prefs",JSON.stringify({...JSON.parse(localStorage.getItem("prefs")||"{}"),...value}));
          window.pagefolioTestStorage(Object.fromEntries(Object.entries(value).map(([key,newValue])=>[key,{newValue}])));
        }},onChanged:{addListener:fn=>storageListeners.push(fn)}},
      });
    },{snapshot,chatId,address,version});
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on("pageerror",error=>errors.push(String(error)));
    await page.goto("https://pagefolio.test/panel.html");
    await page.getByText("Connected",{exact:true}).waitFor();
    assert.equal(await page.locator("#chat").inputValue(),chatId);
    assert.equal(await page.locator("#create-workspace").count(),0);
    await page.waitForFunction(()=>document.querySelector("#summary-model").value==="demo");
    await page.locator("#lead").waitFor();
    if (process.env.UI_SHOTS) {
      await page.screenshot({animations:"disabled",path:path.join(process.env.UI_SHOTS,"en-light-quick.png")});
    }
    await page.getByRole("button",{name:"AI summary",exact:true}).click();
    await page.getByText("A cached summary.",{exact:true}).waitFor();
    assert.equal(await page.locator("#summary-tools").isVisible(),false);
    await page.locator("#toggle-models").click();
    assert.equal(await page.evaluate(()=>localStorage.getItem("summaryCalls")),"1");
    await page.locator("#summary-mode").selectOption("technical");
    await page.getByText("This is a useful source for learning.", {exact:true}).waitFor();
    assert.equal(await page.getByText("A cached summary.",{exact:true}).count(),0);
    await page.locator("#summary-mode").selectOption("deep");
    await page.getByText("A cached summary.",{exact:true}).waitFor();
    await page.evaluate(()=>window.pagefolioTestStorage({lastSummaryModel:{oldValue:"demo",newValue:""}}));
    await page.getByText("This is a useful source for learning.", {exact:true}).waitFor();
    assert.equal(await page.locator("#summary-model").inputValue(),"");
    await page.evaluate(()=>window.pagefolioTestStorage({lastSummaryModel:{oldValue:"",newValue:"demo"}}));
    await page.getByText("A cached summary.",{exact:true}).waitFor();
    await page.locator("#toggle-models").click();
    await page.locator("#view-summary").click();
    assert.equal(await page.locator("#quick-ai").isVisible(),false);
    assert.equal(await page.locator("#summary-status").innerText(),"");
    await page.locator("#sources-tab").click();
    await page.getByText("Account A source",{exact:true}).waitFor();
    await checkLayout(page);
    await page.locator("#filter-toggle").click();
    await page.locator("#source-search").fill("MDN");
    assert.deepEqual(await page.locator(".source-title").allTextContents(),["MDN Web Docs"]);
    await page.locator("#source-search").fill("");
    await page.locator("#filter-toggle").click();
    await page.locator("#local-web").click();
    assert.equal(await page.locator(".snapshot-diff").count(),0);
    assert.deepEqual(await page.locator(".source-title").allTextContents(),["Not attached","Imported link"]);
    await page.locator("#linked-web").click();
    assert.equal(await page.locator(".source-title").count(),5);
    await page.locator("#more-toggle").click();
    await page.locator("#export-format").selectOption("obsidian");
    await page.locator("#export-chat").click();
    await page.locator("#source-action-status").filter({hasText:"Exported 2 snapshots"}).waitFor();
    assert.equal(await page.evaluate(()=>window.exportFormat),"obsidian");
    await page.locator(".row-tools > summary").first().click();
    await page.locator(".snapshot-diff summary").click();
    await page.getByText("+Updated text",{exact:true}).waitFor();
    assert.equal(await page.locator(".diff-remove").textContent(),"-Old text\n");
    const preview=page.locator(".row-tools > details").first();
    await preview.locator("summary").click();
    await page.getByText("Saved summary preview",{exact:true}).waitFor();
    await preview.locator("summary").focus();
    await page.evaluate(()=>window.pagefolioTestSourceTimer());
    assert.equal(await preview.evaluate(node=>node.open),true);
    assert.equal(await preview.locator("summary").evaluate(node=>node===document.activeElement),true);
    await page.evaluate(()=>localStorage.setItem("summaryEligible","false"));
    await page.evaluate(()=>window.pagefolioTestSourceTimer());
    assert.equal(await preview.evaluate(node=>node.open),true);
    await page.getByRole("button",{name:"Page overview",exact:true}).click();
    await page.locator("#summary-account-warning").waitFor({state:"visible"});
    if(!await page.locator("#summary-tools").isVisible()) await page.locator("#toggle-models").click();
    assert.equal(await page.getByRole("button",{name:"Summarize",exact:true}).isDisabled(),true);
    await page.evaluate(()=>localStorage.removeItem("summaryEligible"));
    await page.evaluate(()=>window.pagefolioTestSourceTimer());
    await page.getByText("A cached summary.",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Sources",exact:true}).click();
    await page.getByText("Account A source",{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem("sourceCalls")),"1");
    await page.reload();
    await page.getByText("A cached summary.",{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem("summaryCalls")),"1");
    await page.getByRole("button",{name:"Sources",exact:true}).click();
    await page.getByText("Account A source",{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem("sourceCalls")),"1");
    await page.evaluate(()=>localStorage.setItem("scope","account-B"));
    await page.reload();
    await page.getByText("Connected",{exact:true}).waitFor();
    assert.equal(await page.getByText("A cached summary.",{exact:true}).count(),0);
    await page.getByRole("button",{name:"Sources",exact:true}).click();
    await page.getByText("Account B source",{exact:true}).waitFor();
    assert.equal(await page.getByText("Account A source",{exact:true}).count(),0);
    await page.locator("#overview-tab").click();
    await page.locator("#save").evaluate(button=>{button.click();button.click();});
    await page.waitForFunction(()=>window.saveCalls && !document.querySelector("#save").disabled);
    assert.equal(await page.evaluate(()=>window.saveCalls),1);
    await page.locator("#sources-tab").click();
    if (!await page.locator("#more-tools").isVisible()) await page.locator("#more-toggle").click();
    for(const legacy of [true,false]) {
      await page.evaluate(value=>{window.legacyTools=value;return window.pagefolioTestSourceTimer();},legacy);
      await page.locator("#export-format").waitFor({state:legacy?"hidden":"visible",timeout:3000});
      assert.equal(await page.locator(".snapshot-diff").count(),legacy?0:1);
    }
    await page.getByRole("button",{name:"Documents",exact:true}).click();
    await page.getByText("Sample document",{exact:true}).waitFor();
    const samplePage=await context.newPage();
    await samplePage.setContent("<main>PDF import fixture</main>");
    const pdfBuffer=await samplePage.pdf();
    await samplePage.close();
    await page.locator("#document-file").setInputFiles({name:"sample.pdf",mimeType:"application/pdf",buffer:pdfBuffer});
    await page.getByText("File imported.",{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.uploadBytes),pdfBuffer.length);
    assert.equal(await page.evaluate(()=>window.upload.threadId),chatId);
    assert.match(await page.evaluate(()=>window.upload.pdfText.sections[0].text),/PDF import fixture/);
    await page.locator("#document-file").setInputFiles({name:"bad.pdf",mimeType:"application/pdf",buffer:Buffer.from("no PDF")});
    await page.getByText(/Use an unencrypted PDF/).waitFor();
    const documentSummary=page.locator("#document-list > li > details");
    await documentSummary.locator(":scope > summary").click();
    const documentAI=page.locator(".document-summary-controls");
    await documentAI.waitFor({state:"visible"});
    await page.evaluate(()=>localStorage.setItem("summaryEligible","false"));
    await page.evaluate(()=>window.pagefolioTestSourceTimer());
    await documentAI.waitFor({state:"hidden"});
    assert.equal(await documentSummary.evaluate(node=>node.open),true);
    await page.evaluate(()=>localStorage.removeItem("summaryEligible"));
    await page.evaluate(()=>window.pagefolioTestSourceTimer());
    await documentAI.waitFor({state:"visible"});
    assert.equal(await documentSummary.evaluate(node=>node.open),true);
    assert.deepEqual(errors,[]);
    await page.evaluate(()=>localStorage.setItem("scope","ineligible"));
    await page.reload();
    await page.getByText("Connected",{exact:true}).waitFor();
    await page.getByRole("button",{name:"AI summary",exact:true}).click();
    await page.locator("#summary-account-warning").waitFor({state:"visible"});
    if(!await page.locator("#summary-tools").isVisible()) await page.locator("#toggle-models").click();
    assert.equal(await page.getByRole("button",{name:"Summarize",exact:true}).isDisabled(),true);
    await page.getByRole("button",{name:"Sources",exact:true}).click();
    await page.getByText("Account B source",{exact:true}).waitFor();
    await page.evaluate(()=>localStorage.setItem("scope","unknown"));
    await page.reload();
    await page.locator("#connection").filter({hasText:"Unavailable"}).waitFor();
    assert.equal(await page.getByText("Account B source",{exact:true}).count(),0);
    assert.equal(await page.getByText("A cached summary.",{exact:true}).count(),0);
    await page.evaluate(()=>localStorage.setItem("missingHost","true"));
    await page.reload();
    await page.locator("#connection").filter({hasText:"Unavailable"}).waitFor();
    await page.getByText("This is a useful source for learning.",{exact:true}).waitFor();
    assert.equal(await page.locator("#copy-summary").isEnabled(),true);
    assert.equal(await page.locator("#save").isDisabled(),true);
    await page.evaluate(()=>localStorage.removeItem("missingHost"));
    const cacheSafety=await page.evaluate(async()=>{
      const {cacheGeneration,cachePut,cacheGet,clearCache}=await import("/cache.js");
      const generation=await cacheGeneration();
      await cachePut("summary:test", {overview:"test"}, generation);
      await clearCache();
      await cachePut("summary:test", {overview:"stale"}, generation);
      return await cacheGet("summary:test");
    });
    assert.equal(cacheSafety,null);
    const article=await context.newPage();
    await article.goto(address);
    const text=await article.evaluate(async()=>{
      const {capturePage}=await import("/capture.js");
      return capturePage().blocks.map(x=>x.text).join(" ");
    });
    assert.match(text,/Visible label/);
    assert.doesNotMatch(text,/Collapsed example/);
    const sample = await article.pdf({format:"A4"});
    const extracted = await article.evaluate(async encoded=>{
      const {pdfText}=await import("/documents.js");
      return pdfText(new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],"example.pdf"));
    },sample.toString("base64"));
    assert.equal(extracted.sections[0].label,"Page 1");
    assert.match(extracted.sections[0].text,/Public article/);
    assert.equal(extracted.truncated,false);
    await page.evaluate(()=>localStorage.setItem("scope","account-B"));
    await page.goto("https://pagefolio.test/settings.html#setup");
    await page.locator("#setup-command").waitFor();
    if (process.env.UI_SHOTS) {
      await page.setViewportSize({width:960,height:800});
      await page.goto("https://pagefolio.test/settings.html#general");
      for (const [lang,theme] of [["zh","light"],["en","dark"]]) {
        await page.locator("#interface-language").selectOption(lang);
        await page.locator("#theme").selectOption(theme);
        await page.evaluate(()=>scrollTo(0,0));
        await page.screenshot({animations:"disabled",path:path.join(process.env.UI_SHOTS,lang+"-"+theme+"-settings.png")});
      }
      await page.setViewportSize({width:400,height:820});
      await page.goto("https://pagefolio.test/settings.html#setup");
    }
    for(const [os, command] of [["win","py -3"],["mac","/usr/bin/python3"],["linux","/usr/bin/python3"]]) {
      await page.locator("#setup-platform").selectOption(os);
      assert.equal(await page.locator("#setup-command").textContent(),command+" -I native/register.py fixture");
    }
    await page.locator("#verify-setup").click();
    await page.waitForURL("**/settings.html#connections");
    await page.getByRole("heading",{name:"AI settings"}).waitFor();
    assert.equal(await page.locator("#provider").count(),0);
    const diagnosis=page.locator("#connection-result");
    await diagnosis.filter({hasText:"Connected"}).waitFor();
    assert.equal(await page.locator("#extension-id").textContent(),"fixture");
    const retry = async (key, expected) => {
      await page.evaluate(key=>{
        for(const flag of ["missingHost","codexMissing","noModels"]) localStorage.removeItem(flag);
        if(key) localStorage.setItem(key,"true");
      },key);
      await page.locator("#test-connection").click();
      await diagnosis.filter({hasText:expected}).waitFor();
    };
    await retry("missingHost","Cannot reach the connector");
    assert.equal(await page.locator("#choose-storage").isDisabled(),true);
    await retry("codexMissing","Codex executable unavailable");
    await retry("noModels","no models could be loaded");
    await page.locator("#connector-version").filter({hasText:"Protocol 1"}).waitFor();
    await retry(null,"Connected");
    assert.equal(await page.locator("#default-model").isEnabled(),true);
    await page.evaluate(()=>localStorage.setItem("summaryEligible","false"));
    await page.reload();
    await page.locator("#model-capability-warning").waitFor({state:"visible"});
    assert.equal(await page.locator("#default-model").getAttribute("aria-describedby"),"model-capability-warning");
    await page.locator("#theme").selectOption("dark");
    assert.equal(await page.locator("#model-capability-warning").isVisible(),true);
    assert.deepEqual(errors,[]);
    // The OCR fixture must include the title even after testing controls below the fold.
    await page.evaluate(()=>{location.hash="general";});
    await page.waitForFunction(()=>!document.querySelector("#setup-guide").open);
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:process.env.SCREENSHOT || "/tmp/pagefolio-settings.png"});
    await testUpdates(context,page);
    assert.deepEqual(errors,[]);
    console.log("Chrome: persisted summaries and source indexes, account isolation, local documents, closed disclosure and settings passed.");
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
