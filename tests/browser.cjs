const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../extension");
const address = "https://pagefolio.test/article";
const chatId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const snapshot = { url: address, title: "Pagefolio reading example", truncated: false, blocks: [
  { kind: "text", text: "This is a useful source for learning." },
  { kind: "heading", level: 2, id: "details", text: "Details" },
  { kind: "text", text: "The document describes a useful example." },
] };

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BINARY || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true, chromiumSandbox: true, args: ["--disable-extensions"],
  });
  try {
    const context = await browser.newContext({viewport:{width:400,height:820}});
    await context.route("https://pagefolio.test/**", async route => {
      const url = new URL(route.request().url());
      const name = url.pathname.slice(1);
      if (name === "article") {
        return route.fulfill({contentType:"text/html",body:'<!doctype html><main><p>Public article.</p><details><summary>Visible label</summary><p>Collapsed example</p></details><h2 id="details">Details</h2><p>The document describes a useful example.</p></main>'});
      }
      assert.match(name, /^(?:[a-z0-9-]+\.(?:html|js|css)|icons\/[0-9]+\.png)$/);
      return route.fulfill({ path:path.join(root,name), contentType: name.endsWith(".js") ? "application/javascript" : undefined });
    });
    await context.addInitScript(({snapshot,chatId,address}) => {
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
        if(action==="getCapabilities") return {version:"1.1.0",scope:scope==="unknown"?null:scope,readSession:true,summaryAvailable:scope!=="ineligible"&&localStorage.getItem("summaryEligible")!=="false",pdf:true,ocr:true};
        if(action==="listChats") return {threads:[{id:chatId,name:"Example chat",cwd:"/work/example"}],nextCursor:null};
        if(action==="listSummaryModels") return {models:[{id:"demo",name:"Demo model"}],nextCursor:null};
        if(action==="listNativeSources") return {sources:[],nextCursor:null};
        if(action==="listProvidedSources"||action==="listImportedLinks") return {sources:[],nextCursor:null};
        if(action==="listSources") {
          localStorage.setItem("sourceCalls",String(Number(localStorage.getItem("sourceCalls")||0)+1));
          return {sources:[{url:address,title: scope==="account-A"?"Account A source":"Account B source",snapshotId:"web-"+"a".repeat(32)+".txt",savedAt:"2026-01-01T00:00:00Z"}],nextCursor:null};
        }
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
        tabs:{query:async()=>[{id:8,url:address,status:"complete"}],onActivated:handlers(),onReplaced:handlers(),onUpdated:handlers()},
        scripting:{executeScript:async({func})=>[{documentId:"sample",result:func.name==="capturePage"?snapshot:null}]},
        runtime:{id:"fixture",onMessage:handlers(),sendNativeMessage:async(_,args)=>({ok:true,data:response(args.action,args)}),
          connectNative:()=>{
            const listeners=[],disconnect=[];
            return {onMessage:{addListener:fn=>listeners.push(fn)},onDisconnect:{addListener:fn=>disconnect.push(fn)},
              postMessage(args){queueMicrotask(()=>listeners.forEach(fn=>fn({ok:true,data:args.action==="readSessionBegin"?{ready:true}:response(args.action,args)})));},
              disconnect(){disconnect.forEach(fn=>fn());}};
          },
        },
        storage:{local:{get:async()=>({...prefs,...JSON.parse(localStorage.getItem("prefs")||"{}")}),set:async(value)=>{
          localStorage.setItem("prefs",JSON.stringify({...JSON.parse(localStorage.getItem("prefs")||"{}"),...value}));
        }},onChanged:{addListener:fn=>storageListeners.push(fn)}},
      });
    },{snapshot,chatId,address});
    const page = await context.newPage();
    const errors=[];
    page.on("pageerror",error=>errors.push(String(error)));
    await page.goto("https://pagefolio.test/panel.html");
    await page.getByText("Connected",{exact:true}).waitFor();
    assert.equal(await page.locator("#chat").inputValue(),chatId);
    assert.equal(await page.locator("#create-workspace").count(),0);
    await page.getByRole("button",{name:"AI summary",exact:true}).click();
    await page.getByRole("button",{name:"Summarize",exact:true}).click();
    await page.getByText("A cached summary.",{exact:true}).waitFor();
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
    await page.getByRole("button",{name:"Sources",exact:true}).click();
    await page.getByText("Account A source",{exact:true}).waitFor();
    const preview=page.locator("#source-list details");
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
    await page.getByRole("button",{name:"Documents",exact:true}).click();
    await page.getByText("Sample document",{exact:true}).waitFor();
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
    assert.equal(await page.getByRole("button",{name:"Summarize",exact:true}).isDisabled(),true);
    await page.getByRole("button",{name:"Sources",exact:true}).click();
    await page.getByText("Account B source",{exact:true}).waitFor();
    await page.evaluate(()=>localStorage.setItem("scope","unknown"));
    await page.reload();
    await page.locator("#connection").filter({hasText:"Unavailable"}).waitFor();
    assert.equal(await page.getByText("Account B source",{exact:true}).count(),0);
    assert.equal(await page.getByText("A cached summary.",{exact:true}).count(),0);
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
    await page.evaluate(()=>localStorage.setItem("scope","account-B"));
    await page.goto("https://pagefolio.test/settings.html");
    await page.getByRole("heading",{name:"AI settings"}).waitFor();
    assert.equal(await page.locator("#provider").count(),0);
    await page.evaluate(()=>localStorage.setItem("summaryEligible","false"));
    await page.reload();
    await page.locator("#model-capability-warning").waitFor({state:"visible"});
    assert.equal(await page.locator("#default-model").getAttribute("aria-describedby"),"model-capability-warning");
    await page.locator("#theme").selectOption("dark");
    assert.equal(await page.locator("#model-capability-warning").isVisible(),true);
    assert.deepEqual(errors,[]);
    await page.screenshot({path:process.env.SCREENSHOT || "/tmp/pagefolio-settings.png"});
    console.log("Chrome: persisted summaries and source indexes, account isolation, local documents, closed disclosure and settings passed.");
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
