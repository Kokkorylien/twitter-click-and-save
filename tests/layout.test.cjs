// Regression fixtures for missing button semantics, nested post roots and detail-page reply composers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.XDOWNLOAD_PLAYWRIGHT || 'playwright');
const source = fs.readFileSync(path.join(__dirname, '..', 'twitter-click-and-save.user.js'), 'utf8');
const liveTimeline = fs.readFileSync(path.join(__dirname, 'fixtures', 'x-timeline.html'), 'utf8');
const liveDetail = fs.readFileSync(path.join(__dirname, 'fixtures', 'x-detail.html'), 'utf8');
const liveGrid = fs.readFileSync(path.join(__dirname, 'fixtures', 'x-media-grid.html'), 'utf8');
const id = '1998123456789012345';
const quoteId = '1998123456789012346';
function svg(name) {return `<svg viewBox="0 0 24 24" width="20" height="20"><use href="#icon-${name}"></use></svg>`;}
function bar({labelled=false}={}) {
    const entry=(name,symbol,count)=>{const attrs=name==='like'?(labelled?'data-testid="like" aria-label="5730 次点赞。点赞"':'data-engagement-action="like"'):`data-engagement-action="${name}"`;return `<div class="action ${name}" ${attrs}><button type="button">${svg(symbol)}<span class="number">${count}</span></button></div>`;};
    return `<div class="bar" role="group">${entry('reply','reply',2)}${entry('retweet','repost',577)}${entry('like','heart',5730)}${entry('views','bar-chart','3.6万')}${entry('bookmark','bookmark',652)}${entry('share','share-ios','')}</div>`;
}
function post({labelled=false,nested=false,detail=false,quoted=false,toolbar=true,linkRoot=false}={}) {
    const media=`<a href="/artist/status/${id}/photo/1"><img width="240" height="320" src="https://pbs.twimg.com/media/IMAGE.jpg"></a>`;
    const open=linkRoot?`<div id="post" role="link" data-href="/artist/status/${id}">`:'<article id="post">';
    return `${nested?`<div class="outer" data-href="/artist/status/${id}">`:''}${open}<a href="/artist/status/${id}"><time>Dec 9</time></a><p>推文正文</p><div class="media">${nested?`<li role="listitem" data-href="/artist/status/${id}">${media}</li>`:media}</div>${quoted?`<div class="quote" data-href="/quoted/status/${quoteId}"><a href="/quoted/status/${quoteId}/photo/1"><img width="120" src="https://pbs.twimg.com/media/QUOTE.jpg"></a></div>`:''}${toolbar?bar({labelled}):''}${detail?'<section class="composer"><div contenteditable="true">发布你的回复</div></section>':''}${linkRoot?'</div>':'</article>'}${nested?'</div>':''}`;
}
(async()=>{
    const browser=await chromium.launch({headless:true,...(process.env.XDOWNLOAD_BROWSER?{executablePath:process.env.XDOWNLOAD_BROWSER}:{channel:'msedge'})});
    const context=await browser.newContext({viewport:{width:900,height:1100}});
    let markup='', apiCalls=0;
    await context.route('**/*', route=>{
        if(route.request().isNavigationRequest())return route.fulfill({contentType:'text/html',body:`<!doctype html><html><head><meta charset="utf-8"><style>body{font:14px system-ui}.outer,article{position:relative}article{width:720px}.bar,[role="group"]{display:flex;align-items:center;justify-content:space-between;width:720px}.action,[data-engagement-action]{display:flex;align-items:center;flex:1;min-width:0;cursor:pointer}.action button,[role="group"] .x-engagement-button{display:inline-flex;align-items:center;height:36px;padding:0;border:0}.x-engagement-pill{display:inline-flex;align-items:center;height:36px}.x-engagement-pill svg{width:18.75px;height:18.75px}.min-w-0.flex-1{flex:1;min-width:0}.text-secondary{color:var(--x-fg-secondary,#999)}.x-engagement-button:has(.h-10),.x-engagement-pill.h-10{height:40px}.h-10 svg{width:20px;height:20px}.xdl-slot{flex:0 0 auto}.media img{display:block}.composer{height:160px;margin-top:24px}</style></head><body>${markup}</body></html>`});
        if(route.request().url().includes('/i/api/'))apiCalls++;
        return route.abort();
    });
    let page;
    const errors=[];
    async function start(options, fixture, url='https://x.com/artist/status/'+id) {
        if(page)await page.close();
        markup=fixture||post(options);
        page=await context.newPage();
        page.on('pageerror', error=>errors.push(error.message));
        await page.addInitScript(()=>{
            window.__menus={};
            window.GM={getValue:async(_key,fallback)=>fallback,setValue:async()=>{},registerMenuCommand:(name,fn)=>window.__menus[name]=fn};
            localStorage.setItem('ujs-twitter-click-n-save-settings',JSON.stringify({hideTrends:false,highlightVisitedLinks:false,directLinks:false,handleTitle:false,cssRemoveMultimediaCarousel:false}));
        });
        await page.goto(url);
        await page.addScriptTag({content:source});
        await page.waitForFunction(()=>window.__menus['下载命名设置']);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    }
    async function placed(likeSelector='.like',viewsSelector='.views',size=36) {
        assert.equal(await page.locator(`${likeSelector} + .xdl-slot`).count(),1,'download follows the full like slot as a sibling action');
        assert.equal(await page.locator('.xdl-slot').count(),1,'one entry per post');
        assert.equal(await page.locator('.xdl-fallback').count(),0,'normal posts never get a corner fallback');
        const group=await page.locator('.xdl-slot').boundingBox();
        const main=await page.locator('.xdl-slot > .xdl-button').first().boundingBox();
        const like=await page.locator(`${likeSelector} > button`).boundingBox();
        const likeSlot=await page.locator(likeSelector).boundingBox();
        const next=await page.locator(viewsSelector).boundingBox();
        assert.equal(main.width,size,'primary download has a full native-sized hit target');
        assert.equal(main.height,like.height,'download matches native control height');
        assert(Math.abs(group.width-likeSlot.width)<1,'download participates in the same equal-width action slots');
        assert(group.x>=like.x+like.width-1&&main.x+main.width<=next.x+1,'native controls do not overlap');
    }
    try {
        for(const [name,options] of [
            ['unlabelled SVG use controls',{}],
            ['same-post nested wrappers and media tiles',{nested:true}],
            ['detail page with a reply composer',{detail:true,nested:true}],
            ['status-link roots without articles or button semantics',{linkRoot:true,nested:true,detail:true}],
            ['quoted media without a nested toolbar',{quoted:true,nested:true}],
            ['labelled controls mixed with plain divs',{labelled:true}]
        ]) {await start(options);await placed();console.log('PASS: '+name);}
        await start({},liveTimeline);
        await placed('[data-engagement-action="like"]','[aria-label^="4937"]');
        assert.equal(await page.locator('[data-engagement-action="like"] button[aria-label*="点赞"]').count(),1,'the captured X like button exposes its actual Chinese accessible label');
        console.log('PASS: captured X timeline DOM (Chinese like label, referenced heart SVG, no time element)');
        const primary=page.locator('.xdl-slot > .xdl-button').first();
        const more=page.locator('.xdl-more');
        await primary.scrollIntoViewIfNeeded();
        await page.mouse.move(0,0);
        assert.equal(await more.evaluate(n=>getComputedStyle(n).opacity),'0','the closed row keeps one primary download symbol');
        const beforeHover=await primary.boundingBox();
        await primary.hover();
        await page.waitForFunction(()=>getComputedStyle(document.querySelector('.xdl-more')).opacity==='1');
        assert.deepEqual(await primary.boundingBox(),beforeHover,'revealing media options does not move the primary action');
        await more.focus();
        assert.equal(await more.evaluate(n=>getComputedStyle(n).opacity),'1','keyboard users can find the options control');
        console.log('PASS: hover/focus options preserve the action row layout');
        await page.evaluate(()=>{
            const original=document.querySelector('article').parentElement;
            original.id='with-media';
            const text=original.cloneNode(true);
            text.id='without-media';
            text.querySelectorAll('.xdl-owned,img,video').forEach(n=>n.remove());
            text.innerHTML=text.innerHTML.replaceAll('1998123456789012345','1998123456789012349');
            original.after(text);
        });
        await page.waitForFunction(()=>document.querySelector('#without-media .xdl-spacer'));
        async function alignedRows() {
            const rows=await page.evaluate(()=>['with-media','without-media'].map(id=>{
                const bar=document.getElementById(id).querySelector('[role="group"]');
                return [...bar.children].map(n=>{const r=n.getBoundingClientRect();return {x:r.x,width:r.width};});
            }));
            assert.deepEqual(rows[0],rows[1],'media and text posts reserve identical columns');
        }
        await alignedRows();
        assert.equal(await page.locator('#without-media .xdl-spacer').getAttribute('aria-hidden'),'true');
        assert.equal(await page.locator('#without-media .xdl-spacer button').count(),0,'text placeholders contain no controls or tab stops');
        assert.equal(await page.locator('#without-media .xdl-spacer').evaluate(n=>getComputedStyle(n).visibility),'hidden');
        const optical=await page.locator('#with-media .xdl-slot > button').first().evaluate(n=>{
            const r=n.getBoundingClientRect(),s=n.querySelector('svg').getBoundingClientRect();
            return (s.y+s.height/2)-(r.y+r.height/2);
        });
        assert.equal(optical,-1,'only the download glyph is raised for optical alignment');
        await page.evaluate(()=>document.querySelector('#with-media img').remove());
        await page.waitForFunction(()=>document.querySelectorAll('.xdl-spacer').length===2&&!document.querySelector('.xdl-slot'));
        await alignedRows();
        await page.evaluate(()=>{const image=document.createElement('img');image.src='https://pbs.twimg.com/media/IMAGE.jpg';document.querySelector('#with-media [data-engagement-action="media"]').append(image);});
        await page.waitForFunction(()=>document.querySelectorAll('.xdl-slot').length===1&&document.querySelectorAll('.xdl-spacer').length===1);
        await alignedRows();
        console.log('PASS: media/text rows align and preserve their columns as media appears or disappears');
        for(const [name,html] of [
            ['referenced heart without an action attribute or label',liveTimeline.replace('data-engagement-action="like"','').replace('aria-label="693 次点赞。点赞"','')],
            ['Chinese like label without test IDs or a named heart',liveTimeline.replace('data-engagement-action="like"','').replace('#icon-heart','#icon-other')],
            ['filled referenced heart',liveTimeline.replace('data-engagement-action="like"','').replace('aria-label="693 次点赞。点赞"','').replace('#icon-heart','#icon-heart-filled')]
        ]) {await start({},html);await placed('[role="group"] > :nth-child(3)','[aria-label^="4937"]');console.log('PASS: '+name);}
        await start({},liveDetail);
        await placed('[data-engagement-action="like"]','[data-engagement-action="bookmark"] button',40);
        assert.equal(await page.locator('.composer .xdl-slot').count(),0);
        console.log('PASS: captured detail action row uses 40px controls and preserves the reply composer');
        for(const [scheme,color] of [['light','#536471'],['dark','#999']]) {
            await page.evaluate(({scheme,color})=>{document.documentElement.style.colorScheme=scheme;document.documentElement.style.setProperty('--x-fg-secondary',color);}, {scheme,color});
            const colors=await page.evaluate(()=>{const root=document.querySelector('.xdl-slot');const native=document.querySelector('[data-engagement-action="reply"] > button');return {download:getComputedStyle(root.querySelector('button')).color,native:getComputedStyle(native).color};});
            assert.equal(colors.download,colors.native,'download follows the native theme color without DOM reinsertion');
            await page.evaluate(()=>window.__menus['下载命名设置']());
            assert.equal(await page.locator('.xdl-settings').evaluate(n=>getComputedStyle(n).colorScheme),scheme);
            await page.locator('[data-close]').click();
        }
        console.log('PASS: light/dark native action colors and naming dialog follow the page theme');
        await start({nested:true});
        await page.evaluate(svgMarkup=>{
            document.querySelectorAll('.reply,.retweet,.views,.bookmark').forEach(node=>node.remove());
            document.querySelector('time').parentElement.insertAdjacentHTML('beforeend',svgMarkup);
            document.querySelector('.media').insertAdjacentHTML('beforeend',svgMarkup);
        },svg('share-ios'));
        await page.waitForFunction(()=>!document.querySelector('.xdl-slot'));
        await page.evaluate(html=>document.querySelector('.bar').insertAdjacentHTML('afterbegin',html),`<div class="action reply">${svg('reply')}</div>`);
        await page.waitForFunction(()=>document.querySelector('.like + .xdl-slot'));
        assert.equal(await page.locator('.xdl-slot').count(),1);
        console.log('PASS: a partial toolbar cannot make the whole post look like an action row');
        await start({nested:true,detail:true,toolbar:false});
        assert.equal(await page.locator('.xdl-slot').count(),0,'wait for the post toolbar instead of attaching to the reply area');
        await page.evaluate(html=>document.querySelector('.composer').insertAdjacentHTML('beforebegin',html),bar());
        await page.waitForFunction(()=>document.querySelector('.like + .xdl-slot'));
        await placed();
        console.log('PASS: delayed toolbar yields one entry and no reply-area overlay');
        await page.evaluate(()=>document.querySelector('.like svg').outerHTML=document.querySelector('.like svg').outerHTML.replace('fill="none"','fill="currentColor"'));
        await placed();
        await page.evaluate(()=>{const post=document.querySelector('#post'),wrapper=document.querySelector('.outer');wrapper.replaceWith(post);});
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
        await placed();
        console.log('PASS: toggling the heart and changing same-post wrappers preserve a single entry');
        await page.evaluate(()=>{document.querySelector('.bar').remove();});
        await page.waitForFunction(()=>!document.querySelector('.xdl-slot'));
        await page.evaluate(html=>document.querySelector('.composer').insertAdjacentHTML('beforebegin',html),bar());
        await page.waitForFunction(()=>document.querySelector('.like + .xdl-slot'));
        await placed();
        console.log('PASS: toolbar replacement does not revive a corner fallback');
        await page.evaluate(()=>{const copy=document.querySelector('#post').cloneNode(true);copy.id='post-copy';copy.querySelectorAll('.xdl-owned').forEach(node=>node.remove());document.body.append(copy);});
        await page.waitForFunction(()=>document.querySelectorAll('.like + .xdl-slot').length===2);
        assert.equal(await page.locator('.xdl-slot').count(),2);
        console.log('PASS: repeated posts use semantic control recognition without SVG geometry sampling');
        for(const filter of ['photo','video','']) {
            await start({},liveGrid,'https://x.com/ikaru_illust/media'+(filter?'?filter='+filter:''));
            assert.equal(await page.locator('[role="listitem"] .xdl-fallback').count(),2,'each captured grid card gets one entry without an action toolbar');
            assert.equal(await page.locator('a .xdl-slot').count(),0,'grid actions sit beside the media link, avoiding buttons inside anchors');
            assert.equal(await page.locator('.xdl-spacer').count(),0);
        }
        for(const scheme of ['light','dark']) {
            await page.evaluate(scheme=>document.documentElement.style.colorScheme=scheme,scheme);
            const metrics=await page.locator('[role="listitem"] .xdl-fallback').first().evaluate(node=>{
                const card=node.closest('[data-href]').getBoundingClientRect(),rect=node.getBoundingClientRect(),style=getComputedStyle(node);
                return {inside:rect.left>=card.left&&rect.top>=card.top&&rect.right<=card.right&&rect.bottom<=card.bottom,bg:style.backgroundColor,fg:style.color};
            });
            assert(metrics.inside,'the entire control remains inside its media tile');
            assert.notEqual(metrics.bg,metrics.fg,'fallback controls remain readable in both themes');
        }
        console.log('PASS: captured profile grid on photo/video/all-media URLs, one corner entry per card, dark/light containment');
        await page.evaluate(()=>{
            const root=document.querySelector('[data-href]'),image=root.querySelector('img');
            root.id='grid-recycled';root.setAttribute('data-href','/other/status/1998123456789012399');
            root.querySelectorAll('a').forEach(link=>link.href=link.href.replace('2130449316284379645','1998123456789012399'));
            image.src='https://pbs.twimg.com/media/REPLACEMENT.jpg';
            const copy=root.parentElement.cloneNode(true);copy.querySelector('[id]').removeAttribute('id');
            copy.querySelectorAll('.xdl-owned').forEach(node=>node.remove());document.querySelector('[role="list"]').append(copy);
        });
        await page.waitForFunction(()=>document.querySelectorAll('.xdl-fallback').length===3);
        assert.equal(await page.locator('#grid-recycled .xdl-slot').count(),1);
        await page.evaluate(()=>{const image=document.querySelector('#grid-recycled img');image.dataset.previous=image.src;image.src='data:,'});
        await page.waitForFunction(()=>!document.querySelector('#grid-recycled .xdl-slot'));
        await page.evaluate(()=>{const image=document.querySelector('#grid-recycled img');image.src=image.dataset.previous});
        await page.waitForFunction(()=>document.querySelectorAll('#grid-recycled .xdl-slot').length===1);
        assert.equal(await page.locator('.xdl-fallback').count(),3);
        console.log('PASS: grid cards added, recycled and lazy-loaded retain a single working entry');
        await start({},liveGrid,'https://x.com/ikaru_illust');
        assert.equal(await page.locator('.xdl-fallback').count(),0,'status-link wrappers outside the media grid still wait for a toolbar');
        console.log('PASS: grid support does not enable corner overlays for ordinary posts awaiting their action bar');
        assert.equal(apiCalls,0,'layout detection must not issue API requests');
        assert.deepEqual(errors,[]);
    }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
