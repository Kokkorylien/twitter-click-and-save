// Offline native-router fixture: navigation runs real userscript UI, never X APIs.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.XDOWNLOAD_PLAYWRIGHT||'playwright');
const source=fs.readFileSync(path.join(__dirname,'..','twitter-click-and-save.user.js'),'utf8');
const factory=source.slice(source.indexOf('function createNamingRules()'),source.lastIndexOf('\n})().catch'));
const gridFixture=fs.readFileSync(path.join(__dirname,'fixtures','x-media-grid.html'),'utf8');
const viewerFixture=fs.readFileSync(path.join(__dirname,'fixtures','x-photo-viewer.html'),'utf8');
const ids=['2130449316284379645','2130247155122409629','1998123456789012345'];
(async()=>{
    const browser=await chromium.launch({headless:true,...(process.env.XDOWNLOAD_BROWSER?{executablePath:process.env.XDOWNLOAD_BROWSER}:{channel:'msedge'})});
    const context=await browser.newContext({viewport:{width:1000,height:800}});
    await context.route('**/*',route=>route.request().isNavigationRequest()?route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><body></body>'}):route.abort());
    const errors=[];let page;
    async function start({direct=false,filter='photo'}={}){
        if(page)await page.close();page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
        await page.goto(direct?`https://x.com/ikaru_illust/status/${ids[0]}/photo/1`:`https://x.com/ikaru_illust/media?filter=${filter}`);
        await page.evaluate(({gridFixture,viewerFixture,ids,direct})=>{
            window.__menus={};window.__routes=[];window.__nativeKeys=[];window.__dismissed=0;window.__api=0;window.__downloads=0;
            window.GM={getValue:async(_key,fallback)=>fallback,setValue:async()=>{},registerMenuCommand:(name,fn)=>window.__menus[name]=fn};
            window.settings={imagesHandler:true,videoHandler:true};
            window.API={getTweetMedias:async()=>{window.__api++;throw Error('No downloads during navigation')},interact:async()=>{throw Error('No interactions during navigation')}};
            window.Features={hasHistory:()=>false,downloadEntry:async()=>{window.__downloads++}};
            window.addCSS=css=>{const n=document.createElement('style');n.textContent=css;document.head.append(n)};
            window.__gridURL=location.pathname+location.search;
            const template=document.createElement('template');template.innerHTML=gridFixture;
            window.__append=(id)=>{
                const card=template.content.querySelector('[role=listitem]').cloneNode(true);
                card.innerHTML=card.innerHTML.replaceAll(ids[0],id);
                document.querySelector('[role=list]').append(card);return card;
            };
            window.__renderViewer=(id,index=1)=>{
                const old=document.querySelector('#photo-viewer');old?.remove();
                document.body.insertAdjacentHTML('beforeend',viewerFixture);
                document.querySelector('#photo-viewer img').src=`https://pbs.twimg.com/media/${id}-${index}.jpg`;
                document.querySelector('#photo-viewer').addEventListener('click',()=>window.__dismissed++);
            };
            if(direct)window.__renderViewer(ids[0]);
            else{
                document.body.innerHTML=gridFixture;
                // A second thumbnail from the first post must not become a separate post.
                const copy=window.__append(ids[0]);document.querySelector('[role=list]').children[0].after(copy);
                window.__append(ids[2]);
            }
            document.addEventListener('click',event=>{
                const link=event.target.closest('a[href*="/photo/"]');if(!link)return;
                event.preventDefault();
                const match=link.pathname.match(/\/status\/(\d+)\/photo\/(\d+)/);if(!match)return;
                window.__routes.push(match[1]);
                const finish=()=>{history.pushState(null,'',link.pathname);window.__renderViewer(match[1],Number(match[2]))};
                if(window.__delayRoute)window.__releaseRoute=finish;else queueMicrotask(finish);
            });
            document.addEventListener('keydown',event=>{
                window.__nativeKeys.push(event.key);
                if(!['ArrowLeft','ArrowRight'].includes(event.key)||!document.querySelector('#photo-viewer'))return;
                const match=location.pathname.match(/\/status\/(\d+)\/photo\/(\d+)/);
                if(match?.[1]!==ids[0])return;
                const index=event.key==='ArrowRight'?2:1;
                history.replaceState(null,'',`/ikaru_illust/status/${match[1]}/photo/${index}`);
                document.querySelector('#photo-viewer img').src=`https://pbs.twimg.com/media/${match[1]}-${index}.jpg`;
            });
            // Emulate X's IntersectionObserver-driven infinite grid, not an extra API.
            const nativeScroll=Element.prototype.scrollIntoView;
            Element.prototype.scrollIntoView=function(options){
                window.__scrollLoads=(window.__scrollLoads||0)+1;
                nativeScroll.call(this,options);
                if(window.__nextLoadedId){const id=window.__nextLoadedId;window.__nextLoadedId=null;queueMicrotask(()=>window.__append(id))}
            };
        },{gridFixture,viewerFixture,ids,direct});
        await page.addScriptTag({content:factory+'\ncreateXDownload().then(ui=>{window.__ui=ui;ui.scan(document);new MutationObserver(ui.changed).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["src","href","data-href","aria-label"]});});'});
        await page.waitForFunction(()=>window.__ui);
    }
    const current=()=>page.evaluate(()=>location.pathname.match(/\/status\/(\d+)/)?.[1]);
    async function waitFor(id){await page.waitForFunction(id=>location.pathname.includes('/'+id+'/photo/')&&!document.querySelector('.xdl-browse[aria-busy=true]'),id)}
    async function openFirst(){await page.locator('[role=list] a[href*="/photo/"]').first().click();await page.waitForSelector('.xdl-browse')}
    const buttons=()=>page.locator('.xdl-browse-button');
    try{
        await start();assert.equal(await page.locator('.xdl-browse').count(),0);
        await openFirst();assert.equal(await buttons().count(),2);assert.equal(await buttons().first().isDisabled(),true);
        await page.keyboard.press('ArrowRight');assert.match(page.url(),/\/photo\/2$/);assert.equal(await current(),ids[0]);
        await page.keyboard.press('ArrowLeft');assert.match(page.url(),/\/photo\/1$/);
        await page.keyboard.press('ArrowDown');await waitFor(ids[1]);
        assert.equal(await current(),ids[1],'down skips duplicate thumbnails, follows filtered grid order');
        await page.keyboard.press('ArrowUp');await waitFor(ids[0]);
        await buttons().last().hover();assert.equal(await buttons().last().evaluate(n=>n.matches(':hover')),true);
        await buttons().last().click();await waitFor(ids[1]);
        await buttons().last().click();await waitFor(ids[2]);
        assert.equal(await page.evaluate(()=>window.__dismissed),0);
        assert.equal(await page.locator('.xdl-browse').count(),1);
        console.log('PASS: Up/Down and physical buttons follow grid order, deduplicate posts, preserve native Left/Right and do not dismiss');

        await page.evaluate(()=>{const n=document.createElement('textarea');n.id='reply-input';document.querySelector('#photo-viewer').append(n)});
        await page.locator('#reply-input').focus();await page.keyboard.press('ArrowUp');assert.equal(await current(),ids[2]);
        await page.locator('#reply-input').evaluate(n=>n.remove());
        await page.evaluate(()=>{const n=document.createElement('div');n.id='editable-reply';n.contentEditable='plaintext-only';n.textContent='Reply';document.querySelector('#photo-viewer').append(n)});
        await page.locator('#editable-reply').focus();await page.keyboard.press('ArrowUp');assert.equal(await current(),ids[2]);
        await page.locator('#editable-reply').evaluate(n=>n.remove());
        await page.keyboard.press('Shift+ArrowUp');assert.equal(await current(),ids[2]);
        await page.evaluate(()=>{const menu=document.createElement('div');menu.setAttribute('role','menu');menu.textContent='Menu';document.querySelector('#photo-viewer').append(menu)});
        await page.keyboard.press('ArrowUp');assert.equal(await current(),ids[2]);
        await page.evaluate(()=>document.querySelector('[role=menu]').remove());
        await page.evaluate(()=>window.__menus['下载行为设置']());
        await page.keyboard.press('ArrowUp');assert.equal(await current(),ids[2]);await page.locator('[data-close]').click();
        console.log('PASS: text fields, modifier keys, native menus and settings keep their keyboard behavior');

        const gridReads=await page.evaluate(async()=>{
            const list=document.querySelector('[role=list]'),query=list.querySelectorAll;
            let reads=0;list.querySelectorAll=function(selector){if(selector.includes('a[href*="/status/"]'))reads++;return query.call(this,selector)};
            const node=document.createElement('div');node.setAttribute('role','list');document.querySelector('#photo-viewer').append(node);
            node.append(document.createElement('span'));node.lastChild.textContent='A new viewer reply';
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            list.querySelectorAll=query;node.remove();return reads;
        });
        assert.equal(gridReads,0,'unrelated viewer mutations must not rescan the entire background grid');
        console.log('PASS: viewer replies and unrelated DOM changes reuse the captured grid sequence');

        await page.evaluate(()=>window.__delayRoute=true);
        await page.keyboard.press('ArrowUp');await page.keyboard.press('ArrowUp');
        assert.equal(await buttons().first().isDisabled(),true,'a pending route cannot be submitted twice');
        const before=await page.evaluate(()=>window.__routes.length);
        await page.evaluate(()=>{window.__delayRoute=false;window.__releaseRoute()});await waitFor(ids[1]);
        assert.equal(await page.evaluate(()=>window.__routes.length),before);
        console.log('PASS: asynchronous native routing is guarded against duplicate presses');

        await page.keyboard.press('ArrowDown');await waitFor(ids[2]);
        const nextId='1998123456789012399';await page.evaluate(id=>window.__nextLoadedId=id,nextId);
        await page.keyboard.press('ArrowDown');await waitFor(nextId);
        assert.equal(await page.evaluate(()=>window.__scrollLoads),1,'end-of-list navigation asks native grid scrolling to load more');
        console.log('PASS: reaching the loaded boundary continues after native grid appends older media posts');

        const beforeEnd=await page.evaluate(()=>window.__routes.length);
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction(()=>document.querySelector('.xdl-browse-note')?.textContent.includes('已到当前已载入列表末尾'),null,{timeout:8000});
        assert.equal(await page.evaluate(()=>window.__routes.length),beforeEnd,'the end never wraps to an unrelated post');
        await page.evaluate(()=>{document.querySelector('#photo-viewer').remove();history.pushState(null,'',window.__gridURL)});
        await page.waitForSelector('.xdl-browse',{state:'detached'});
        assert.match(page.url(),/media\?filter=photo$/);
        await openFirst();assert.equal(await page.locator('.xdl-browse').count(),1,'closing and reopening does not duplicate controls');
        assert.equal(await page.evaluate(()=>window.__api),0);assert.equal(await page.evaluate(()=>window.__downloads),0);
        console.log('PASS: boundary feedback, close/reopen lifecycle and no download/API/interaction work during browsing');

        await start({filter:'video'});await openFirst();await page.keyboard.press('ArrowDown');await waitFor(ids[1]);
        assert.equal(await current(),ids[1]);
        await start({direct:true});assert.equal(await page.locator('.xdl-browse').count(),0,'a direct photo URL cannot invent the source filter sequence');
        await page.keyboard.press('ArrowRight');assert.match(page.url(),/\/photo\/2$/);
        console.log('PASS: current media filter stays scoped; standalone photo URLs retain native browsing');
        assert.deepEqual(errors,[]);console.log('All navigation tests passed offline.');
    }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
