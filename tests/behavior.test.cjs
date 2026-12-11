// Offline interaction tests: native controls and transfers are mocked; every request is intercepted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.XDOWNLOAD_PLAYWRIGHT || 'playwright');
const source = fs.readFileSync(path.join(__dirname, '..', 'twitter-click-and-save.user.js'), 'utf8');
const factory = source.slice(source.indexOf('function createNamingRules()'), source.lastIndexOf('\n})().catch'));
const id = '1998123456789012345', quoteId = '1998123456789012346';
const behaviorKey = 'xdownload-behavior-v1', namingKey = 'xdownload-naming-v1';
function post(domId, tweetId=id, {legacy=false, quote=false}={}) {
    const action = name => `<div class='action' ${legacy?'':`data-engagement-action='${name}'`}><button class='native-${name}' id='${name}-${domId}' ${legacy?`data-testid='${name}'`:''} aria-pressed='false' ${name==='retweet'?"aria-haspopup='menu' aria-expanded='false'":"aria-label='326 次点赞。点赞'"}>${name}</button></div>`;
    return `<article id='${domId}' data-href='/artist/status/${tweetId}'><a href='/artist/status/${tweetId}'>Date</a><a href='/artist/status/${tweetId}/photo/1'><img width='140' height='100' src='https://pbs.twimg.com/media/A.jpg'></a>${quote?post('quote',quoteId):''}<div class='bar'><div><button>Reply</button></div>${action('retweet')}${action('like')}<div><button>Views</button></div><div><button>Share</button></div></div></article>`;
}
(async()=>{
    const browser = await chromium.launch({headless:true,...(process.env.XDOWNLOAD_BROWSER?{executablePath:process.env.XDOWNLOAD_BROWSER}:{channel:'msedge'})});
    const context = await browser.newContext({viewport:{width:900,height:1100}});
    let markup = '', page;
    const errors = [];
    await context.route('**/*', route => route.request().isNavigationRequest()
        ? route.fulfill({contentType:'text/html',body:`<!doctype html><html><meta charset='utf-8'><style>body{font:14px system-ui}article{width:650px}.bar{display:flex;justify-content:space-between}.action{flex:1}button{height:36px}img{display:block}</style><body>${markup}</body></html>`})
        : route.abort());
    async function start(options={}, store={}) {
        if (page) await page.close();
        markup = options.banner ? "<a id='banner' href='/artist/header_photo'><img width='300' height='100' src='https://pbs.twimg.com/profile_banners/123/456'></a>"
            : options.viewer ? `<div id='one' role='dialog'><a href='/artist/status/${id}/photo/1'><img width='140' height='100' src='https://pbs.twimg.com/media/A.jpg'></a></div>`
            : post('one',id,options)+(options.duplicate?post('two',id,options):'');
        page = await context.newPage();
        page.on('pageerror', error=>errors.push(error.message));
        await page.goto(`https://x.com/artist/status/${id}`);
        await page.evaluate(({options,store,id,quoteId})=>{
            window.__options=options; window.__store=store; window.__menus={}; window.__events=[]; window.__downloads=[];
            window.GM={getValue:async(key,fallback)=>window.__store[key]??fallback,
                setValue:async(key,value)=>{if(window.__saveFail)throw Error('storage unavailable');window.__store[key]=value},
                registerMenuCommand:(name,fn)=>window.__menus[name]=fn};
            window.settings={imagesHandler:true,videoHandler:true};
            window.addCSS=css=>{const style=document.createElement('style');style.textContent=css;document.head.append(style)};
            const entries=()=>[...[0,1].map(index=>({tweet_id:id,screen_name:'artist',media_id:'A'+index,type:'photo',index,download_url:`https://pbs.twimg.com/media/A${index}.jpg` })),
                ...(options.quote?[{tweet_id:quoteId,screen_name:'quoted',media_id:'Q',type:'photo',index:0,download_url:'https://pbs.twimg.com/media/Q.jpg'}]:[])];
            window.API={getTweetMedias:async()=>{
                window.__events.push({type:'metadata'});
                if(options.failAPI)throw Error('metadata unavailable');
                if(options.delayAPI)await new Promise(resolve=>window.__releaseMetadata=resolve);
                return entries();
            },interact:async(tweetId,action)=>{window.__events.push({type:'api-interaction',id:tweetId,action});return '已提交；最终状态以 X 页面为准'}};
            window.Features={hasHistory:()=>false,downloadEntry:async media=>{
                window.__events.push({type:'download',id:media.tweet_id}); window.__downloads.push(media.media_id);
                if(options.failTransfer)throw Error('transfer failed');
                return {};
            }};
            const selected=(button,action)=>{
                button.setAttribute('aria-pressed','true');
                if(options.legacy){button.setAttribute('data-testid',action==='like'?'unlike':'unretweet');button.removeAttribute('aria-pressed')}
            };
            window.__settleLike=domId=>selected(document.querySelector(`#${domId} > .bar .native-like`),'like');
            document.querySelectorAll('article').forEach(root=>{
                const like=root.querySelector(':scope > .bar .native-like');
                if(options.liked)selected(like,'like');
                like.addEventListener('click',()=>{
                    window.__events.push({type:like.getAttribute('aria-pressed')==='true'||like.dataset.testid==='unlike'?'unlike':'like',root:root.id});
                    if(!options.delayLike&&!options.likeNoop)selected(like,'like');
                });
                const trigger=root.querySelector(':scope > .bar .native-retweet');
                if(options.reposted)selected(trigger,'retweet');
                trigger.addEventListener('click',()=>{
                    const menuId='menu-'+root.id;
                    if(trigger.getAttribute('aria-expanded')==='true'){
                        document.getElementById(menuId)?.remove(); trigger.setAttribute('aria-expanded','false'); return;
                    }
                    window.__events.push({type:'open-repost',root:root.id});
                    trigger.setAttribute('aria-expanded','true');
                    const menu=document.createElement('div'); menu.id=menuId; menu.setAttribute('role','menu');
                    if(!options.unrelatedMenu&&!options.legacy){
                        trigger.setAttribute('aria-controls',menuId); menu.setAttribute('aria-labelledby',trigger.id);
                    }
                    menu.innerHTML=`<div role='menuitem' ${options.legacy?"data-testid='retweetConfirm'":''}>转帖</div><div role='menuitem'>引用</div>`;
                    const [confirm,quote]=menu.children;
                    confirm.addEventListener('click',()=>{
                        window.__events.push({type:'repost',root:root.id});
                        if(!options.repostNoop)selected(trigger,'retweet');
                        trigger.setAttribute('aria-expanded','false');menu.remove();
                    });
                    quote.addEventListener('click',()=>window.__events.push({type:'quote',root:root.id}));
                    if(options.undoOnly)confirm.textContent='撤销转帖';
                    if(options.recycle)root.setAttribute('data-href','/other/status/1998123456789012399');
                    document.body.append(menu);
                });
            });
        },{options,store,id,quoteId});
        await page.addScriptTag({content:factory+'\ncreateXDownload().then(ui=>{window.__ui=ui;ui.scan(document);new MutationObserver(ui.changed).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["data-href","src","data-testid","aria-pressed"]});});'});
        await page.waitForFunction(()=>window.__ui);
    }
    const enabled = action=>({[behaviorKey]:{enabled:true,action}});
    const events = type=>page.evaluate(type=>window.__events.filter(event=>event.type===type),type);
    const main = (root='one')=>page.locator(`#${root} > .bar .xdl-slot > .xdl-button:not(.xdl-more)`);
    async function download(root='one') {
        await main(root).evaluate(node=>node.click());
        await page.waitForFunction(root=>document.querySelector(`#${root} > .bar .xdl-slot`)?.dataset.state!=='busy',root);
    }
    async function settled(pattern, root='one') {
        await page.waitForFunction(({root,pattern})=>new RegExp(pattern).test(document.querySelector(`#${root} > .bar .xdl-slot > .xdl-button`)?.title),{root,pattern});
    }
    try {
        await start(); await download();
        assert.equal((await events('like')).length,0); assert.equal((await events('open-repost')).length,0);
        assert.equal((await events('download')).length,2);
        await page.evaluate(()=>window.__menus['下载行为设置']());
        assert.equal(await page.locator('[name=enabled]').isChecked(),false);
        assert.equal(await page.locator('[name=action]').isDisabled(),true);
        await page.locator('[data-close]').click();
        console.log('PASS: default off and opening settings do not interact');

        await start({}, {[namingKey]:{template:'custom_{tweetId}_{index}'}});
        await page.locator('.xdl-more').evaluate(node=>node.click());
        await page.getByRole('button',{name:'下载行为设置',exact:true}).click();
        await page.locator('[name=enabled]').check(); await page.locator('[name=action]').selectOption('repost');
        await page.locator('[data-save]').click(); await page.waitForSelector('.xdl-behavior',{state:'detached'});
        const saved=await page.evaluate(()=>window.__store);
        assert.deepEqual(saved[behaviorKey],{enabled:true,action:'repost',saveMethod:'auto'});
        assert.equal(saved[namingKey].template,'custom_{tweetId}_{index}');
        await download(); await settled('自动转发：已触发');
        assert.equal((await events('repost')).length,1,'saving takes effect without reload');
        await start({},saved); await page.evaluate(()=>window.__menus['下载行为设置']());
        assert.equal(await page.locator('[name=enabled]').isChecked(),true);
        assert.equal(await page.locator('[name=action]').inputValue(),'repost');
        await page.locator('[data-reset]').click();
        assert.equal(await page.locator('[name=enabled]').isChecked(),false);
        await page.locator('[data-save]').click(); await download();
        assert.equal((await events('open-repost')).length,0);
        console.log('PASS: both settings entrances, immediate application, persisted mode, isolated storage and reset');

        await start(); await page.evaluate(()=>{window.__saveFail=true;window.__menus['下载行为设置']()});
        await page.locator('[name=enabled]').check(); await page.locator('[data-save]').click();
        await page.waitForFunction(()=>document.querySelector('.xdl-validation').textContent.includes('保存失败'));
        await page.locator('[data-close]').click(); await download();
        assert.equal((await events('like')).length,0,'failed saving does not enable the feature');
        console.log('PASS: failed settings persistence remains off with a visible error');

        for(const legacy of [false,true]) {
            await start({legacy},enabled('like')); await download(); await settled('自动点赞：已触发');
            await download(); await settled('已操作，跳过');
            assert.equal((await events('like')).length,1); assert.equal((await events('unlike')).length,0);
            assert.equal((await events('download')).length,4,'repeated downloads still download files');
            await start({legacy,liked:true},enabled('like')); await download(); await settled('已操作，跳过');
            assert.equal((await events('like')).length,0);
            assert.equal((await events('unlike')).length,0);
            console.log(`PASS: ${legacy?'legacy':'modern'} Like once per multi-media download; selected state is preserved`);
        }
        for(const legacy of [false,true]) {
            await start({legacy},enabled('repost')); await download(); await settled('自动转发：已触发');
            await download(); await settled('已操作，跳过');
            assert.equal((await events('open-repost')).length,1); assert.equal((await events('repost')).length,1);
            assert.equal((await events('quote')).length,0); assert.equal(await page.locator('[role=menu]').count(),0);
            await start({legacy,reposted:true},enabled('repost')); await download(); await settled('已操作，跳过');
            assert.equal((await events('open-repost')).length,0);
            console.log(`PASS: ${legacy?'legacy retweetConfirm':'captured X menu association and Chinese label'}; only normal Repost, preserve selected state`);
        }

        await start({delayAPI:true},enabled('like')); await main().evaluate(node=>node.click());
        await page.waitForFunction(()=>window.__releaseMetadata);
        assert.equal((await events('like')).length,0); assert.equal((await events('download')).length,0);
        await page.evaluate(()=>window.__releaseMetadata()); await settled('自动点赞：已触发');
        const order=await page.evaluate(()=>window.__events.map(event=>event.type));
        assert.deepEqual(order,['metadata','like','download','download']);
        await start({failAPI:true},enabled('like')); await download();
        assert.equal((await events('like')).length,0); assert.equal((await events('download')).length,0);
        console.log('PASS: interaction starts only after successful media discovery, at transfer start');

        await start({delayLike:true,duplicate:true},enabled('like'));
        await download('one'); await download('two');
        assert.equal((await events('like')).length,1,'same-post concurrent views share the pending interaction');
        assert.equal((await events('download')).length,4,'interaction wait does not delay files');
        await page.evaluate(()=>window.__settleLike('one')); await settled('已触发','one'); await settled('已触发','two');
        console.log('PASS: pending interaction is shared across duplicate views without blocking downloads');

        await start({quote:true},enabled('like'));
        await page.locator('#one > .bar .xdl-more').evaluate(node=>node.click());
        await page.waitForFunction(()=>document.querySelector('.xdl-menu')?.textContent.includes('@quoted'));
        assert.equal((await events('like')).length,0,'opening a media menu does not interact');
        await page.locator('.xdl-menu-item').filter({hasText:/图片 01/}).last().click(); await settled('已触发');
        assert.deepEqual((await events('like')).map(event=>event.root),['one']);
        assert.deepEqual(await page.evaluate(()=>window.__downloads),['Q']);
        console.log('PASS: selecting quoted media interacts with the clicked outer post only');

        for(const options of [{unrelatedMenu:true},{undoOnly:true},{repostNoop:true},{likeNoop:true}]) {
            const action=options.likeNoop?'like':'repost';
            await start(options,enabled(action)); await download();
            assert.equal((await events('download')).length,2,'a pending/failed interaction never interrupts files');
            await settled('未完成');
            if(!options.repostNoop)assert.equal((await events('repost')).length,0,'do not use unrelated or undo menus');
            assert.equal((await events('quote')).length,0);
            await page.locator('.xdl-more').evaluate(node=>node.click());
            assert.match(await page.locator('.xdl-menu').innerText(),/未完成/);
        }
        console.log('PASS: unrelated menu, Undo-only menu and unconfirmed actions fail visibly without blocking downloads');

        await start({recycle:true},enabled('repost')); await download();
        assert.equal((await events('repost')).length,0,'recycled post IDs must never receive a stale confirmation');
        assert.equal((await events('download')).length,2);
        await start({viewer:true},enabled('like')); await page.locator('.xdl-fallback > .xdl-button').first().click();
        await page.waitForFunction(()=>document.querySelector('.xdl-fallback > .xdl-button').title.includes('自动点赞：已提交'));
        assert.equal((await events('download')).length,2); assert.equal((await events('like')).length,0);
        assert.deepEqual((await events('api-interaction')).map(({id,action})=>({id,action})),[{id,action:'like'}]);
        await start({banner:true},enabled('like')); await page.locator('.xdl-fallback > .xdl-button').first().click();
        await page.waitForFunction(()=>window.__downloads.length===1);
        assert(!await page.locator('.xdl-fallback > .xdl-button').first().getAttribute('title').then(title=>title.includes('自动点赞')));
        assert.equal((await events('api-interaction')).length,0);
        console.log('PASS: recycled posts are rejected; views without controls use the post API; profile banners skip interaction');

        assert.deepEqual(errors,[],'no uncaught browser errors');
        console.log('All behavior tests passed; no real Like, Repost or media requests were sent.');
    } finally {await context.close(); await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
