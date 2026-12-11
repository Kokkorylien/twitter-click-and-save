// Offline integration tests: every request is intercepted; no X login or network is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {chromium} = require(process.env.XDOWNLOAD_PLAYWRIGHT || 'playwright');
const source = fs.readFileSync(path.join(__dirname, '..', 'twitter-click-and-save.user.js'), 'utf8');
new vm.Script(source);
const id = '1998123456789012345';
const quoteId = '1998123456789012346';
const liveGrid = fs.readFileSync(path.join(__dirname, 'fixtures', 'x-media-grid.html'), 'utf8')
    .replaceAll('ikaru_illust','artist').replaceAll('2130449316284379645',id).replaceAll('2130247155122409629',quoteId);
const liveViewer = fs.readFileSync(path.join(__dirname, 'fixtures', 'x-photo-viewer.html'), 'utf8');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aA1sAAAAASUVORK5CYII=', 'base64');
function photo(name) { return {type:'photo', id_str:name, media_key:'3_'+name, media_url_https:`https://pbs.twimg.com/media/${name}.jpg`, expanded_url:`https://x.com/artist/status/${id}/photo/1`, url:'https://t.co/media', display_url:'pic.twitter.com/media'}; }
function video(name, type='video') { return {...photo(name), type, media_url_https:`https://pbs.twimg.com/ext_tw_video_thumb/${name}/img/poster.jpg`, video_info:{variants:[{content_type:'application/x-mpegURL',url:'https://video.twimg.com/playlist.m3u8'},{content_type:'video/mp4',bitrate:128000,url:`https://video.twimg.com/${name}-low.mp4`},{content_type:'video/mp4',bitrate:2560000,url:`https://video.twimg.com/${name}-high.mp4`}]}}; }
function tweet(tweetId, author, media, quoted) { return {__typename:'Tweet', rest_id:tweetId, core:{user_results:{result:{legacy:{screen_name:author,name:'画师/Artist'}}}}, legacy:{id_str:tweetId,created_at:'Mon Dec 07 16:30:00 +0000 2026',full_text:'冬日:速写? https://t.co/media',extended_entities:{media}}, ...(quoted ? {quoted_status_result:{result:quoted}} : {})}; }
function fixture({modern=false, quoted=false, toolbar=true, empty=false, photoCount=2}={}) {
    const open=modern ? `<div id="post" role="link" data-href="/artist/status/${id}">` : '<article id="post" data-testid="tweet">';
    const close=modern ? '</div>' : '</article>';
    const photos=photoCount===1?'<a href="/artist/status/'+id+'/photo/1"><img src="https://pbs.twimg.com/media/A.jpg"></a>':`<a href="/artist/status/${id}/photo/1"><img src="https://pbs.twimg.com/media/A.jpg"></a><a href="/artist/status/${id}/photo/2"><img src="https://pbs.twimg.com/media/B.jpg"></a>`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{font:14px system-ui;margin:20px}#post{width:600px;max-width:100%}.bar{display:flex;justify-content:space-between}.media img{width:140px;height:100px}.slot{display:flex}button{color:inherit}.bar svg{width:20px;height:20px}</style></head><body>${open}<a class="timestamp" href="/artist/status/${id}"><time datetime="2026-12-07T16:30:00Z">Dec 8</time></a><div data-testid="User-Name"><a href="/artist"><span>Artist Display</span></a></div><div data-testid="tweetText">Wintry note</div><div class="media">${empty?'':photos}</div>${quoted?`<div data-href="/quoted/status/${quoteId}"><a href="/quoted/status/${quoteId}/photo/1"><img width="140" height="100" src="https://pbs.twimg.com/media/Q.jpg"></a></div>`:''}${toolbar?`<div class="bar" ${modern?'':'role="group"'}><div class="slot"><button aria-label="Reply">回复</button></div><div class="slot"><button aria-label="Repost">转发</button></div><div class="slot" id="like-slot"><button ${modern?'aria-label="326 Likes. Like"':'data-testid="like"'}>♡ 326</button></div><div class="slot"><button aria-label="View">浏览量</button></div><div class="slot"><button aria-label="Share">分享</button></div></div>`:''}${close}</body></html>`;
}
(async()=>{
    const browser=await chromium.launch({headless:true,...(process.env.XDOWNLOAD_BROWSER?{executablePath:process.env.XDOWNLOAD_BROWSER}:{channel:'msedge'})});
    const context=await browser.newContext({acceptDownloads:true,timezoneId:'Asia/Hong_Kong'});
    let html=fixture(), result=tweet(id,'artist',[photo('A'),photo('B')]);
    let apiCalls=0, failMedia='', failAPI=false, sampleOnly=false, pngOnly=false;
    let interactionState={favorited:false,retweeted:false}, interactionFailure='', holdInteraction=false, releaseInteraction;
    const interactionRequests=[];
    const fetched=[], errors=[];
    await context.route('**/*',async route=>{
        const request=route.request(), url=new URL(request.url());
        if(request.isNavigationRequest()) return route.fulfill({contentType:'text/html',body:html});
        if(url.hostname==='abs.twimg.com')return route.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body:'export async function nf(){return btoa("offline-transaction")}'});
        if(url.pathname.includes('/i/api/graphql/')) {
            if(request.method()==='POST'){
                const body=request.postDataJSON(),action=url.pathname.endsWith('/FavoriteTweet')?'like':url.pathname.endsWith('/CreateRetweet')?'repost':'unknown';
                interactionRequests.push({action,body,headers:request.headers()});
                if(holdInteraction)await new Promise(resolve=>releaseInteraction=resolve);
                if(interactionFailure)return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({errors:[{message:interactionFailure}]})});
                interactionState[action==='like'?'favorited':'retweeted']=true;
                return route.fulfill({contentType:'application/json',body:JSON.stringify(action==='like'?{data:{favorite_tweet:'Done'}}:{data:{create_retweet:{retweet_results:{result:{rest_id:'2130000000000000000'}}}}})});
            }
            apiCalls++;
            const responseTweet={...result,legacy:{...result.legacy,...interactionState}};
            return route.fulfill({status:failAPI?429:200,contentType:'application/json',body:JSON.stringify(failAPI?{errors:[{message:'Rate limit'}]}:{data:{tweetResult:{result:responseTweet}}})});
        }
        if(url.hostname==='pbs.twimg.com'||url.hostname==='video.twimg.com') {
            fetched.push({url:request.url(),type:request.resourceType(),method:request.method()});
            const missingPNG=request.resourceType()==='fetch'&&pngOnly&&url.searchParams.get('format')==='jpg';
            const fail=request.resourceType()==='fetch'&&(url.pathname.includes(failMedia||'NEVER_MATCH')||sampleOnly&&['orig','4096x4096'].includes(url.searchParams.get('name')));
            return route.fulfill({status:missingPNG?404:fail?503:200,headers:{'access-control-allow-origin':'*','last-modified':'Mon, 07 Dec 2026 16:20:00 GMT'},contentType:url.hostname==='video.twimg.com'?'video/mp4':pngOnly?'image/png':'image/jpeg',body:png});
        }
        return route.abort();
    });
    let page;
    async function start(options={},store={}) {
        if(page)await page.close();
        html=options.grid||options.viewer?`<!doctype html><html><head><meta charset="utf-8"></head><body>${options.viewer?liveViewer:liveGrid}</body></html>`:fixture(options);
        page=await context.newPage();
        page.on('pageerror',error=>errors.push(error.message));
        page.on('console',msg=>{if(msg.type()==='error'&&msg.text().startsWith('[XDownload]'))errors.push(msg.text());});
        await page.addInitScript(({store,options})=>{
            window.__store=store;window.__menus={};
            window.GM={getValue:async(key,fallback)=>window.__store[key]??fallback,setValue:async(key,value)=>{window.__store[key]=value},registerMenuCommand:(label,fn)=>{window.__menus[label]=fn}};
            window.__managedDownloads=[];window.__managerError=options.failManager;
            if(options.mobile)Object.defineProperty(navigator,'userAgent',{value:'Mozilla/5.0 (Linux; Android 14) Chrome/130.0.0.0 Mobile Safari/537.36 EdgA/130.0.0.0'});
            if(options.manager){
                GM.info={downloadMode:options.downloadMode||'browser'};
                GM.download=async details=>{
                    window.__managedDownloads.push(details);
                    if(options.delayManager)await new Promise(resolve=>window.__releaseManager=resolve);
                    if(window.__managerError)throw {error:window.__managerError};
                    return {id:window.__managedDownloads.length};
                };
            }
            if(options.legacyManager){
                window.GM_info={downloadMode:options.downloadMode||'browser'};
                window.GM_download=details=>{
                    window.__managedDownloads.push({...details,onload:undefined,onerror:undefined});
                    const finish=()=>window.__managerError?details.onerror({error:window.__managerError}):details.onload({id:window.__managedDownloads.length});
                    if(options.delayManager)window.__releaseManager=finish;else queueMicrotask(finish);
                    return {abort(){}};
                };
            }
            localStorage.setItem('ujs-twitter-click-n-save-settings',JSON.stringify({hideTrends:false,highlightVisitedLinks:false,directLinks:false,handleTitle:false,cssRemoveMultimediaCarousel:false}));
        },{store,options});
        await page.goto(options.grid?'https://x.com/artist/media?filter=photo':options.viewer?`https://x.com/artist/status/${id}/photo/1`:'https://x.com/home');
        if(options.viewer)await page.evaluate(()=>{
            window.__dismissed=0;
            document.querySelector('#photo-viewer').addEventListener('click',()=>{window.__dismissed++});
        });
        await page.addScriptTag({content:source});
        await page.waitForFunction(()=>window.__menus['下载命名设置']);
    }
    const downloads=[];
    function capture(){page.on('download',download=>downloads.push(download));}
    async function waitForDownloads(expected) {
        if(downloads.length>=expected)return;
        await new Promise((resolve,reject)=>{
            const listener=()=>{if(downloads.length>=expected){clearTimeout(timer);page.off('download',listener);resolve();}};
            const timer=setTimeout(()=>{page.off('download',listener);reject(new Error(`Expected ${expected} download events, received ${downloads.length}`));},10000);
            page.on('download',listener);
        });
    }
    async function downloadMain(expected) {
        const total=downloads.length+expected;
        await page.locator('.xdl-slot > .xdl-button').first().click();
        await page.waitForFunction(()=>{const group=document.querySelector('.xdl-slot');return group&&group.dataset.state!=='busy'&&group.dataset.state!=='idle'});
        await waitForDownloads(total);
    }
    try {
        await start();capture();
        assert.equal(await page.locator('.xdl-slot').count(),1);
        assert.equal(await page.locator('#like-slot + .xdl-slot').count(),1);
        assert.equal(apiCalls,0,'showing the button must not fetch metadata');
        const idleSymbol=await page.locator('.xdl-slot > .xdl-button > svg').first().innerHTML();
        await downloadMain(2);
        assert.equal(downloads.length,2);
        assert.deepEqual(downloads.map(d=>d.suggestedFilename()),[`artist_2026-12-08_${id}_01.jpg`,`artist_2026-12-08_${id}_02.jpg`]);
        assert.equal(apiCalls,1);
        assert(fetched.filter(r=>r.type==='fetch').every(r=>new URL(r.url).searchParams.get('name')==='orig'));
        assert.match(await page.locator('.xdl-slot').innerText(),/已发起 2/);
        assert.equal(await page.locator('.xdl-mark').count(),1,'completed downloads retain the download symbol with one small status mark');
        assert.equal(await page.locator('.xdl-slot > .xdl-button > svg').first().innerHTML(),idleSymbol,'the main action keeps the same symbol after download');
        console.log('PASS: old DOM, exact placement, lazy metadata, original images, ordered names, actual browser downloads');

        await page.evaluate(()=>{document.querySelector('#like-slot').innerHTML='<button data-testid="unlike">♥ 327</button>';});
        await page.waitForFunction(()=>document.querySelectorAll('#like-slot + .xdl-slot').length===1);
        assert.equal(await page.locator('.xdl-slot').count(),1);
        assert.equal(await page.locator('.xdl-slot').count(),1);
        await page.evaluate(()=>{const post=document.querySelector('#post');post.outerHTML=post.outerHTML.replaceAll('1998123456789012345','1998123456789012399');});
        await page.waitForFunction(()=>document.querySelectorAll('#like-slot + .xdl-slot').length===1);
        // Re-rendered markup includes no JS listeners; the script must replace stale controls.
        console.log('PASS: like state changes and article replacement');

        result=tweet(id,'artist',[photo('A'),video('V')],tweet(quoteId,'quoted',[photo('Q')]));
        await start({modern:true,quoted:true});capture();
        assert.equal(await page.locator('#like-slot + .xdl-slot').count(),1);
        await page.locator('#like-slot + .xdl-slot .xdl-more').click();
        await page.waitForFunction(()=>document.querySelector('.xdl-menu')?.textContent.includes('@quoted'));
        assert.match(await page.locator('.xdl-menu').innerText(),/本条推文.*@artist/s);
        await page.keyboard.press('Escape');
        const before=downloads.length;
        await downloadMain(2);
        assert.equal(downloads.length-before,2,'main action excludes quoted media');
        assert(downloads.at(-1).suggestedFilename().endsWith('_02.mp4'));
        assert(fetched.some(r=>r.type==='fetch'&&r.url.endsWith('V-high.mp4')));
        assert(!fetched.some(r=>r.type==='fetch'&&r.url.endsWith('V-low.mp4')));
        console.log('PASS: modern DOM without test IDs, quoted media grouping, highest bitrate MP4, mixed order');

        await page.evaluate(()=>window.__menus['下载命名设置']());
        await page.setViewportSize({width:390,height:844});
        await page.emulateMedia({colorScheme:'dark'});
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'narrow layout must not overflow');
        if(process.env.XDOWNLOAD_SCREENSHOT) await page.screenshot({path:process.env.XDOWNLOAD_SCREENSHOT});
        await page.setViewportSize({width:1280,height:720});
        await page.emulateMedia({colorScheme:'light'});
        await page.locator('[name="template"]').fill('{author}_{date}_{text}_{tweetId}');
        await page.locator('[name="timezone"]').selectOption('utc');
        assert.match(await page.locator('.xdl-preview').innerText(),/2026-12-07/);
        await page.locator('[name="template"]').fill('{unknown}');
        assert.equal(await page.locator('[data-save]').isDisabled(),true);
        await page.locator('[name="template"]').fill('{author}_{date}_{text}_{tweetId}');
        await page.locator('[data-save]').click();
        await page.waitForFunction(()=>!document.querySelector('.xdl-settings'));
        const stored=await page.evaluate(()=>window.__store);
        assert.equal(stored['xdownload-naming-v1'].timezone,'utc');
        await start({},stored);capture();
        await downloadMain(2);
        assert.match(downloads.at(-1).suggestedFilename(),/^artist_2026-12-07_冬日_速写_.*_02\.mp4$/);
        console.log('PASS: settings validation, UTC date boundary, illegal characters, automatic indices, persistent settings');

        result=tweet(id,'artist',[photo('A'),photo('B')]);failMedia='/B';
        await start();capture();
        const count=downloads.length;
        await downloadMain(1);
        assert.equal(downloads.length-count,1);
        assert.equal(await page.locator('.xdl-slot').getAttribute('data-state'),'error');
        failMedia='';
        await downloadMain(1);
        assert.equal(downloads.length-count,2,'retry downloads only the failed item');
        assert.equal(await page.locator('.xdl-slot').getAttribute('data-state'),'done');
        console.log('PASS: partial failure preserves success and retries only the failed file');

        await start({empty:true});
        assert.equal(await page.locator('.xdl-slot').count(),0);
        assert.equal(await page.locator('#like-slot + .xdl-spacer').count(),1,'text posts keep a noninteractive download column');
        await page.evaluate(()=>{document.querySelector('.media').innerHTML='<a href="/artist/status/1998123456789012345/photo/1"><img src="https://pbs.twimg.com/media/A.jpg"></a>';});
        await page.waitForFunction(()=>document.querySelector('#like-slot + .xdl-slot'));
        assert.equal(await page.locator('.xdl-slot').count(),1);
        console.log('PASS: text-only posts and media arriving after initial render');

        // A DOM node may be reused without being removed from the timeline.
        await page.evaluate(()=>{document.querySelector('.timestamp').href='/other/status/1998123456789012399';document.querySelector('.media a').href='/other/status/1998123456789012399/photo/1';document.querySelector('.media img').src='https://pbs.twimg.com/media/C.jpg';});
        await page.waitForFunction(()=>document.querySelector('#like-slot + .xdl-slot')?.dataset.state==='idle');
        result=tweet('1998123456789012399','other',[photo('C')]);capture();
        await downloadMain(1);
        assert.match(downloads.at(-1).suggestedFilename(),/^other_.*_1998123456789012399_01\.jpg$/);
        console.log('PASS: recycled timeline nodes download the new post');

        result=tweet(id,'artist',[photo('PNG')]);pngOnly=true;
        await start();capture();
        await downloadMain(1);
        assert(downloads.at(-1).suggestedFilename().endsWith('.png'));
        assert(fetched.some(r=>r.type==='fetch'&&r.url.includes('format=png')&&r.url.includes('name=orig')));
        pngOnly=false;
        console.log('PASS: PNG original recovery and actual file extension');

        result=tweet(id,'artist',[photo('SAMPLE')]);sampleOnly=true;
        await start();capture();
        await downloadMain(1);
        assert(downloads.at(-1).suggestedFilename().endsWith('_[sample].jpg'));
        assert.equal(await page.locator('.xdl-slot').getAttribute('data-state'),'error');
        assert(!JSON.parse(await page.evaluate(()=>localStorage.getItem('ujs-twitter-click-n-save-downloaded-image-names'))).includes('SAMPLE'));
        sampleOnly=false;
        console.log('PASS: original unavailable falls back visibly and does not record an original download');

        result=tweet(id,'artist',[video('GIF','animated_gif')]);
        await start({empty:true});capture();
        await page.evaluate(()=>{document.querySelector('.media').innerHTML='<img src="https://pbs.twimg.com/amplify_video_thumb/GIF/img/poster.jpg">';});
        await page.waitForFunction(()=>document.querySelector('#like-slot + .xdl-slot'));
        await downloadMain(1);
        assert(downloads.at(-1).suggestedFilename().endsWith('_01.mp4'));
        console.log('PASS: lazy video posters and GIF media saved as MP4');

        result=tweet(id,'artist',[],tweet(quoteId,'quoted',[photo('Q')]));
        await start({quoted:true,empty:true});capture();
        assert.match(await page.locator('#like-slot + .xdl-slot > .xdl-button').first().getAttribute('aria-label'),/引用/);
        await downloadMain(1);
        assert.match(downloads.at(-1).suggestedFilename(),new RegExp(`^quoted_.*_${quoteId}_01\\.jpg$`));
        console.log('PASS: quote-only posts preserve the original author and post ID');

        // No article wrapper or toolbar in an isolated media view.
        result=tweet(id,'artist',[photo('VIEWER')]);
        await start({empty:true,toolbar:false});capture();
        await page.evaluate(()=>{document.body.innerHTML='<a href="/artist/status/1998123456789012345/photo/1"><img width="200" src="https://pbs.twimg.com/media/VIEWER.jpg"></a>';});
        await page.waitForFunction(()=>document.querySelector('.xdl-fallback'));
        await downloadMain(1);
        assert(downloads.at(-1).suggestedFilename().endsWith('_01.jpg'));
        console.log('PASS: isolated photo view keeps a line-icon download entry');

        const beforeBannerAPI=apiCalls;
        await page.evaluate(()=>{document.body.innerHTML='<div><img width="200" src="https://pbs.twimg.com/profile_banners/123/1796659200/1500x500"></div>';});
        await page.waitForFunction(()=>document.querySelector('.xdl-fallback'));
        await downloadMain(1);
        assert.equal(apiCalls,beforeBannerAPI);
        console.log('PASS: profile banners download without a tweet API request');

        result=tweet(id,'artist',[photo('GRID1'),photo('GRID2')]);
        const beforeGridAPI=apiCalls;
        await start({grid:true});capture();
        assert.equal(await page.locator('[role="listitem"] .xdl-fallback').count(),2);
        assert.equal(apiCalls,beforeGridAPI,'showing a grid never fetches metadata');
        await downloadMain(2);
        assert.equal(apiCalls,beforeGridAPI+1);
        assert.deepEqual(downloads.slice(-2).map(d=>d.suggestedFilename()),[`artist_2026-12-08_${id}_01.jpg`,`artist_2026-12-08_${id}_02.jpg`]);
        const recycledId='1998123456789012399';
        result=tweet(recycledId,'artist',[photo('GRID3')]);
        await page.evaluate(({id,recycledId})=>{
            const root=document.querySelector('[data-href]');root.setAttribute('data-href','/artist/status/'+recycledId);
            root.querySelectorAll('a').forEach(link=>link.href=link.href.replace(id,recycledId));
            root.querySelector('img').src='https://pbs.twimg.com/media/GRID3.jpg';
        },{id,recycledId});
        await page.waitForFunction(()=>document.querySelector('[data-href] .xdl-slot')?.dataset.state==='idle');
        await downloadMain(1);
        assert.match(downloads.at(-1).suggestedFilename(),new RegExp(`_${recycledId}_01\\.jpg$`));
        assert.equal(apiCalls,beforeGridAPI+2,'recycled grid cards fetch their new post instead of cached old entries');
        console.log('PASS: captured photo grid, per-post original downloads and recycled card identity');

        result=tweet(id,'artist',[photo('AUTO')]);
        await context.addCookies([{name:'ct0',value:'offline-csrf',domain:'x.com',path:'/'}]);
        for(const action of ['like','repost']){
            interactionState={favorited:false,retweeted:false};
            const before=interactionRequests.length;
            await start({grid:true},{'xdownload-behavior-v1':{enabled:true,action}});capture();
            await downloadMain(1);
            await page.waitForFunction(()=>document.querySelector('.xdl-fallback > button').title.includes('已提交'));
            assert.equal(interactionRequests.length,before+1);
            const request=interactionRequests.at(-1);
            assert.equal(request.action,action);assert.equal(request.body.variables.tweetId,id);
            assert.equal(request.body.variables.engagementRequest,null);
            assert.equal(request.headers['x-csrf-token'],'offline-csrf');
            assert.equal(request.headers['x-client-transaction-id'],Buffer.from('offline-transaction').toString('base64'));
            assert.equal(await page.locator('script[type=module]').count(),0,'transaction bridge cleans up its script');
            await downloadMain(1);
            await page.waitForFunction(()=>document.querySelector('.xdl-fallback > button').title.includes('已操作，跳过'));
            assert.equal(interactionRequests.length,before+1,'fresh server state prevents a second mutation');
        }
        console.log('PASS: full userscript grid Like/Repost API, current post ID, transaction bridge and selected-state skip');
        interactionState={favorited:false,retweeted:false};holdInteraction=true;
        await start({grid:true},{'xdownload-behavior-v1':{enabled:true,action:'like'}});capture();
        await downloadMain(1);
        await page.waitForFunction(()=>document.querySelector('.xdl-fallback > button').title.includes('处理中'));
        await new Promise(resolve=>{const timer=setInterval(()=>{if(releaseInteraction){clearInterval(timer);resolve()}},10)});
        interactionFailure='Account temporarily restricted';holdInteraction=false;releaseInteraction();releaseInteraction=null;
        await page.waitForFunction(()=>document.querySelector('.xdl-fallback > button').title.includes('Account temporarily restricted'));
        assert.equal(await page.locator('.xdl-fallback').first().getAttribute('data-state'),'done','interaction rejection does not overwrite download success');
        interactionFailure='';
        console.log('PASS: delayed API mutation does not delay file transfer; rejection is reported separately');

        interactionState={};
        const beforeUnknown=interactionRequests.length;
        await start({grid:true},{'xdownload-behavior-v1':{enabled:true,action:'like'}});capture();
        await downloadMain(1);
        await page.waitForFunction(()=>document.querySelector('.xdl-fallback > button').title.includes('无法确认推文互动状态'));
        assert.equal(interactionRequests.length,beforeUnknown,'unknown interaction state must not cause a write');
        interactionState={favorited:false,retweeted:false};

        await start({viewer:true});capture();
        const viewerButton=page.locator('#photo-viewer .xdl-slot > .xdl-button').first();
        const hit=await viewerButton.evaluate(node=>{const r=node.getBoundingClientRect();return node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))});
        assert(hit,'real viewer pointer-events:none ancestors must not swallow the download hit target');
        await viewerButton.hover();
        assert.equal(await viewerButton.evaluate(node=>node.matches(':hover')),true);
        await downloadMain(1);
        assert.equal(await page.evaluate(()=>window.__dismissed),0,'physical download click must not reach the viewer dismissal handler');
        await page.locator('#photo-viewer .xdl-more').click();
        assert.equal(await page.locator('.xdl-menu').count(),1,'physical menu click remains accessible in the viewer');
        assert.equal(await page.evaluate(()=>window.__dismissed),0);
        await page.keyboard.press('Escape');
        console.log('PASS: captured photo viewer physical hover/download/menu clicks work without dismissing the media page');

        async function openGridViewer() {
            await page.evaluate(({html,id})=>{
                history.pushState(null,'',`/artist/status/${id}/photo/1`);
                document.body.insertAdjacentHTML('beforeend',html);
            },{html:liveViewer,id});
            await page.waitForFunction(()=>document.querySelector('#photo-viewer .xdl-slot'));
        }
        async function viewerDownload(expected) {
            const total=downloads.length+expected;
            await page.locator('#photo-viewer .xdl-slot > .xdl-button').first().click();
            await page.waitForFunction(()=>document.querySelector('#photo-viewer .xdl-slot')?.dataset.state!=='busy');
            await waitForDownloads(total);
        }
        const gridSlot=()=>page.locator('[role="listitem"]').first().locator('.xdl-slot');
        result=tweet(id,'artist',[photo('SYNC_A'),photo('SYNC_B')]);
        await start({grid:true});capture();
        const beforeSyncAPI=apiCalls;
        await openGridViewer();await viewerDownload(2);
        assert.equal(await gridSlot().getAttribute('data-state'),'done','viewer completion updates the mounted grid without reloading');
        assert.equal(await gridSlot().locator('.xdl-mark').count(),1);
        assert.equal(await page.locator('[role="listitem"]').nth(1).locator('.xdl-mark').count(),0,'other posts remain unchanged');
        assert.equal(apiCalls,beforeSyncAPI+1,'history propagation reuses known media without more metadata requests');
        await page.locator('[role="listitem"]').first().locator('.xdl-more').click();
        assert.equal(await page.locator('.xdl-menu-item').filter({hasText:'有下载记录'}).count(),2,'the grid menu reads the synchronized full media history');
        assert.equal(apiCalls,beforeSyncAPI+1,'opening the synchronized menu does not refetch metadata');
        await page.keyboard.press('Escape');
        await page.evaluate(()=>{document.querySelector('#photo-viewer').remove();history.back()});
        assert.equal(await gridSlot().locator('.xdl-mark').count(),1,'the mark survives closing the viewer');
        console.log('PASS: viewer completion immediately marks the matching grid card, no reload or extra API request');

        result=tweet(id,'artist',[photo('PART_A'),photo('PART_B')]);failMedia='PART_B';
        await start({grid:true});capture();await openGridViewer();await viewerDownload(1);
        assert.equal(await gridSlot().locator('.xdl-mark').count(),0,'partial failure must not mark an entire grid post complete');
        failMedia='';await viewerDownload(1);
        assert.equal(await gridSlot().locator('.xdl-mark').count(),1,'retrying the remaining file synchronizes full completion');

        result=tweet(id,'artist',[photo('SAMPLE_SYNC')]);sampleOnly=true;
        await start({grid:true});capture();await openGridViewer();await viewerDownload(1);
        assert.equal(await gridSlot().locator('.xdl-mark').count(),0,'sample fallback is not propagated as original-media history');
        sampleOnly=false;
        console.log('PASS: partial and fallback downloads keep grid history accurate; a successful retry synchronizes');

        result=tweet(id,'artist',[photo('REUSE_SYNC')]);
        await start({grid:true});capture();await openGridViewer();
        await page.evaluate(({id,quoteId})=>{
            const root=document.querySelector('[role="listitem"] [data-href]');
            root.setAttribute('data-href','/artist/status/'+quoteId);
            root.querySelectorAll('a').forEach(a=>a.href=a.href.replace(id,quoteId));
        },{id,quoteId});
        await viewerDownload(1);
        assert.equal(await gridSlot().locator('.xdl-mark').count(),0,'a recycled grid card does not inherit the previous post mark');
        console.log('PASS: viewer history propagation respects recycled grid post identity');

        result=tweet(id,'artist',[photo('RULE')]);
        await start({}, {'xdownload-naming-v1':{template:'CON'}});capture();
        await downloadMain(1);
        assert.equal(downloads.at(-1).suggestedFilename(),'_CON.jpg');
        result=tweet(id,'artist',[photo('LONG')]);result.legacy.full_text='😀长正文/?'.repeat(80);
        await start({}, {'xdownload-naming-v1':{template:'{text}_{tweetId}_{index}',textLength:120}});capture();
        await downloadMain(1);
        const longName=downloads.at(-1).suggestedFilename();
        assert(longName.length<=204);assert(longName.includes(id));assert(!/[/?]/.test(longName));
        result=tweet(id,'artist',[photo('IMG'),video('VID')]);
        await start({}, {'xdownload-naming-v1':{separate:true,imageTemplate:'图_{tweetId}_{index}',videoTemplate:'视频_{tweetId}_{index}'}});capture();
        await downloadMain(2);
        assert.equal(downloads.at(-2).suggestedFilename(),`图_${id}_01.jpg`);
        assert.equal(downloads.at(-1).suggestedFilename(),`视频_${id}_02.mp4`);
        console.log('PASS: Windows reserved names, long Unicode names retain IDs, separate image/video templates, narrow dark settings');

        failAPI=true;await start();
        await downloadMain(0);
        assert.match(await page.locator('.xdl-slot > .xdl-button').first().getAttribute('title'),/429/);
        assert.equal(await page.locator('.xdl-slot > .xdl-button').first().isDisabled(),false);
        console.log('PASS: API errors show an actionable message and allow retry');

        failAPI=false;
        result=tweet(id,'artist',[photo('TASK_PHOTO'),video('TASK_VIDEO')]);
        await start({manager:true,mobile:true});capture();
        const beforeTasks=downloads.length, beforeHeaders=fetched.length;
        await downloadMain(0);
        const tasks=await page.evaluate(()=>window.__managedDownloads);
        assert.equal(tasks.length,2);
        assert(tasks.every(task=>task.saveAs===false&&task.conflictAction==='uniquify'));
        assert.match(tasks[0].url,/format=jpg&name=orig$/);
        assert.match(tasks[1].url,/TASK_VIDEO-high\.mp4$/);
        assert.deepEqual(tasks.map(task=>task.name),[`artist_2026-12-08_${id}_01.jpg`,`artist_2026-12-08_${id}_02.mp4`]);
        assert(fetched.slice(beforeHeaders).filter(r=>r.type==='fetch').every(r=>r.method==='HEAD'),'task mode probes only headers; media bodies go straight to the manager');
        assert.equal(downloads.length,beforeTasks,'task mode never clicks a page download link');
        console.log('PASS: Android auto mode hands original URLs and custom names to GM.download with saveAs:false, only HEAD probes and no page save');

        result=tweet(id,'artist',[photo('MAIN_SINGLE')]);
        const beforeFastApi=apiCalls;
        await start({manager:true,mobile:true,photoCount:1},{'xdownload-naming-v1':{template:'{author}_{displayName}_{date}_{text}_{tweetId}_{index}'}});capture();
        await downloadMain(0);
        const directTask=await page.evaluate(()=>window.__managedDownloads[0]);
        assert.equal(apiCalls,beforeFastApi,'a visible single-photo timeline post must not wait for a tweet metadata request before creating its download task');
        assert.equal(directTask.name,`artist_Artist Display_2026-12-08_Wintry note_${id}_01.jpg`,'the fast path preserves author, display name, date, text, ID and index filename tokens');
        assert.equal(directTask.saveAs,false);
        assert(fetched.slice(beforeHeaders).filter(r=>r.type==='fetch').every(r=>r.method==='HEAD'));
        console.log('PASS: single-photo main action uses visible metadata immediately; custom filename rules remain intact');

        result=tweet(id,'artist',[photo('TASK_PENDING')]);
        await start({manager:true,mobile:true,delayManager:true});capture();
        await page.locator('.xdl-slot > .xdl-button').first().click();
        await page.waitForFunction(()=>window.__managedDownloads.length===1);
        assert.equal(await page.locator('.xdl-slot').getAttribute('data-state'),'busy');
        assert(!JSON.parse(await page.evaluate(()=>localStorage.getItem('ujs-twitter-click-n-save-downloaded-image-names'))).includes('TASK_PENDING'),'pending manager save must not mark history');
        await page.locator('.xdl-slot > .xdl-button').first().evaluate(n=>n.click());
        assert.equal(await page.evaluate(()=>window.__managedDownloads.length),1);
        await page.evaluate(()=>window.__releaseManager());
        await page.waitForFunction(()=>document.querySelector('.xdl-slot').dataset.state==='done');
        assert(JSON.parse(await page.evaluate(()=>localStorage.getItem('ujs-twitter-click-n-save-downloaded-image-names'))).includes('TASK_PENDING'));
        console.log('PASS: manager completion owns history updates; pending saves cannot be submitted twice');

        result=tweet(id,'artist',[photo('TASK_FAILED')]);
        await start({manager:true,mobile:true,failManager:'not_whitelisted'});capture();
        const beforeFailure=downloads.length;
        await downloadMain(0);
        assert.match(await page.locator('.xdl-slot > .xdl-button').first().getAttribute('title'),/扩展名未获油猴允许/);
        assert.match(await page.locator('.xdl-toast').innerText(),/扩展名未获油猴允许/,'touch users must see a persistent explanation without relying on hover titles');
        assert(!JSON.parse(await page.evaluate(()=>localStorage.getItem('ujs-twitter-click-n-save-downloaded-image-names'))).includes('TASK_FAILED'));
        assert.equal(downloads.length,beforeFailure,'failure must not fall back to a page confirmation');
        await page.evaluate(()=>window.__managerError=null);await downloadMain(0);
        assert.equal(await page.locator('.xdl-slot').getAttribute('data-state'),'done');
        console.log('PASS: manager rejection stays visible, records no history and never falls back; user retry can succeed');

        pngOnly=true;result=tweet(id,'artist',[photo('TASK_PNG')]);
        await start({manager:true,mobile:true});await downloadMain(0);
        const pngTask=await page.evaluate(()=>window.__managedDownloads[0]);
        assert(pngTask.name.endsWith('.png'));assert.match(pngTask.url,/format=png&name=orig$/);pngOnly=false;
        sampleOnly=true;result=tweet(id,'artist',[photo('TASK_SAMPLE')]);
        await start({manager:true,mobile:true});await downloadMain(0);
        assert((await page.evaluate(()=>window.__managedDownloads[0].name)).endsWith('_[sample].jpg'));
        assert(!JSON.parse(await page.evaluate(()=>localStorage.getItem('ujs-twitter-click-n-save-downloaded-image-names'))).includes('TASK_SAMPLE'));sampleOnly=false;
        console.log('PASS: task mode keeps PNG recovery, original-size fallbacks, sample names and accurate history');

        result=tweet(id,'artist',[photo('TASK_SETTING')]);
        await start({manager:true});capture();await downloadMain(1);
        assert.equal(await page.evaluate(()=>window.__managedDownloads.length),0,'desktop automatic mode retains page save');
        await page.evaluate(()=>window.__menus['下载行为设置']());
        await page.locator('[name=saveMethod]').selectOption('task');await page.locator('[data-save]').click();
        await page.waitForSelector('.xdl-behavior',{state:'detached'});await downloadMain(0);
        assert.equal(await page.evaluate(()=>window.__managedDownloads.length),1,'manual task selection applies without reload');
        const savedTransport=await page.evaluate(()=>window.__store);
        assert.equal(savedTransport['xdownload-behavior-v1'].saveMethod,'task');
        await start({manager:true},savedTransport);await downloadMain(0);
        assert.equal(await page.evaluate(()=>window.__managedDownloads.length),1,'task selection persists across reloads');
        await page.evaluate(()=>window.__menus['下载行为设置']());
        await page.locator('[name=saveMethod]').selectOption('page');await page.locator('[data-save]').click();
        await page.waitForSelector('.xdl-behavior',{state:'detached'});capture();await downloadMain(1);
        assert.equal(await page.evaluate(()=>window.__managedDownloads.length),1,'page fallback is an explicit user choice');
        console.log('PASS: desktop behavior, immediate manual task/page selection and persisted settings');

        await start({manager:true,mobile:true,downloadMode:'native'},{'xdownload-behavior-v1':{saveMethod:'task'}});capture();
        await downloadMain(0);
        assert.match(await page.locator('.xdl-slot > .xdl-button').first().getAttribute('title'),/将下载模式改为浏览器 API/);
        assert.equal(await page.evaluate(()=>window.__managedDownloads.length),0);
        await start({mobile:true},{'xdownload-behavior-v1':{saveMethod:'task'}});await downloadMain(0);
        assert.match(await page.locator('.xdl-slot > .xdl-button').first().getAttribute('title'),/没有下载接口/);
        console.log('PASS: unsupported/native manager configurations explain the required setup before starting a save');

        result=tweet(id,'artist',[photo('TASK_LEGACY')]);
        await start({legacyManager:true,mobile:true},{'xdownload-behavior-v1':{saveMethod:'task'}});await downloadMain(0);
        const legacyTask=await page.evaluate(()=>window.__managedDownloads[0]);
        assert.equal(legacyTask.name,`artist_2026-12-08_${id}_01.jpg`);
        assert.equal(legacyTask.saveAs,false);
        assert.equal(await page.evaluate(()=>document.querySelector('.xdl-slot').dataset.state),'done');
        await page.evaluate(()=>window.__menus['下载行为设置']());
        assert.match(await page.locator('[data-download-mode]').innerText(),/浏览器 API/);
        console.log('PASS: legacy GM_download/GM_info works and failures are readable on touch screens');

        result=tweet(id,'artist',[photo('TASK_SYNC')]);
        await start({grid:true,manager:true,mobile:true});capture();await openGridViewer();await viewerDownload(0);
        assert.equal(await gridSlot().locator('.xdl-mark').count(),1,'manager completion synchronizes the external grid');
        console.log('PASS: manager completion immediately synchronizes viewer and grid history');
        assert.deepEqual(errors,[]);
        for(const download of downloads) assert.equal(await download.failure(),null);
        console.log(`PASS: ${downloads.length} actual downloads completed inside the offline browser fixture; no script errors`);
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
