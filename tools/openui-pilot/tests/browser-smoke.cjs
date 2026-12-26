// Run with Playwright and a Chromium executable available locally.
const {chromium}=require('playwright'); const http=require('node:http'), fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname,'../dist');
 const server=http.createServer((req,res)=>{let f=path.join(root,req.url==='/'?'index.html':req.url);if(!f.startsWith(root+path.sep)||!fs.existsSync(f)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(f));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:360,height:800}});let errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:'))external.push(r.url())});
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.getByText('Offline rendering ready',{exact:true}).waitFor({timeout:6000});
 console.log('Initial status rendered');
 await page.getByRole('button',{name:'Checklist',exact:true}).click();
 await page.getByText('A17 test checklist',{exact:true}).waitFor({timeout:6000});
 await page.getByRole('checkbox',{name:'Open The Word'}).check();
 console.log('Checklist rendered and interactive');
 await page.getByRole('button',{name:'Replay stream'}).click();
 await page.waitForTimeout(1600);
 assert(await page.getByText('A17 test checklist',{exact:true}).isVisible());
 console.log('Stream replay completed');
 await page.getByRole('button',{name:'Results table',exact:true}).click();await page.getByText('PRISM assignment',{exact:true}).waitFor({timeout:6000});assert.equal(await page.getByRole('row').count(),3);await page.getByRole('button',{name:'Replay stream'}).click();await page.waitForTimeout(1800);assert.equal(await page.getByRole('row').count(),3);console.log('Dynamic results table and replay rendered');
 await page.locator('#source').fill('root = Query("secret")');await page.getByRole('button',{name:'Render',exact:true}).click();await page.getByRole('alert').waitFor();
 assert.equal(external.length,0);assert.equal(errors.length,0);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 console.log('Blocked query, no external requests or JS errors, fits 360px viewport');
 if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT});
 }finally{if(browser)await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
