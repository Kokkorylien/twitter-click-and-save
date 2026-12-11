// ==UserScript==
// @name        X Click'n'Save — 操作栏下载与自定义命名
// @version     2.0.12-2026.12.11
// @namespace   local.xdownload
// @description 在 X 喜欢按钮右侧下载图片/视频，支持自定义文件名、下载记录及照片查看器跨推文浏览。
// @match       https://twitter.com/*
// @match       https://x.com/*
// @homepageURL https://github.com/Kokkorylien/twitter-click-and-save
// @license     GPL-3.0
// @grant       GM.registerMenuCommand
// @grant       GM.getValue
// @grant       GM.setValue
// @grant       GM.download
// @grant       GM.info
// @grant       GM_download
// @grant       GM_info
// @updateURL   none
// @downloadURL none
// @run-at      document-end
// @author      [Alt'tiRi], XDownload contributors
// ==/UserScript==
// ---------------------------------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------------------------------



// Local fork of AlttiRi/twitter-click-and-save, based on commit 572b9f9e3fd51a0f2fc439cd08259ad520adc3c7.
// This fork's interface and naming changes are maintained separately from upstream.



// ---------------------------------------------------------------------------------------------------------------------
(async function () {
"use strict";

const sitename = location.hostname.replace(".com", ""); // "twitter" | "x"
// ---------------------------------------------------------------------------------------------------------------------
// --- "Imports" --- //
const {StorageNames, StorageNamesOld} = getStorageNames();

const {verbose, debugPopup} = getDebugSettings(); // --- For debug --- //
// localStorage.setItem("ujs-twitter-click-n-save-verbose",  true); // To  enable the debug console log
// localStorage.setItem("ujs-twitter-click-n-save-verbose", false); // To disable the debug console log


const {
    sleep, fetchResource, downloadBlob,
    addCSS,
    getCookie,
    throttle,
    xpath, xpathAll,
    responseProgressProxy,
    formatDate,
    toLineJSON,
    isFirefox,
    isFirefoxUserscriptContext,
    getBrowserName,
    formatSizeWinLike,
} = getUtils({verbose});

const LS = hoistLS({verbose});

const API = hoistAPI();
const Features = hoistFeatures();
const I18N = getLanguageConstants();

const {
    downloadedImages,
    downloadedImageTweetIds,
    downloadedVideoTweetIds,
    imagesHistoryBy,
} = getLocalStorages();

// ---------------------------------------------------------------------------------------------------------------------

function getStorageNames() {
    // New LocalStorage key names 2023.07.05
    const StorageNames = {
        settings:                "ujs-twitter-click-n-save-settings",
        settingsImageHistoryBy:  "ujs-twitter-click-n-save-settings-image-history-by",
        downloadedImageNames:    "ujs-twitter-click-n-save-downloaded-image-names",
        downloadedImageTweetIds: "ujs-twitter-click-n-save-downloaded-image-tweet-ids",
        downloadedVideoTweetIds: "ujs-twitter-click-n-save-downloaded-video-tweet-ids",

        migrated:                "ujs-twitter-click-n-save-migrated",     // Currently unused
        browserName:             "ujs-twitter-click-n-save-browser-name", // Hidden settings
        verbose:                 "ujs-twitter-click-n-save-verbose",      // Hidden settings for debug
        debugPopup:              "ujs-twitter-click-n-save-debug-popup",  // Hidden settings for debug
    };
    const StorageNamesOld = {
        settings:                "ujs-click-n-save-settings",
        settingsImageHistoryBy:  "ujs-images-history-by",
        downloadedImageNames:    "ujs-twitter-downloaded-images-names",
        downloadedImageTweetIds: "ujs-twitter-downloaded-image-tweet-ids",
        downloadedVideoTweetIds: "ujs-twitter-downloaded-video-tweet-ids",
    };
    return {StorageNames, StorageNamesOld};
}

function getDebugSettings() {
    let verbose    = false;
    let debugPopup = false;
    try {
        verbose    = Boolean(JSON.parse(localStorage.getItem(StorageNames.verbose)));
    } catch (err) {}
    try {
        debugPopup = Boolean(JSON.parse(localStorage.getItem(StorageNames.debugPopup)));
    } catch (err) {}

    return {verbose, debugPopup};
}

const historyHelper = getHistoryHelper();
historyHelper.migrateLocalStore();

// ---------------------------------------------------------------------------------------------------------------------
/**
 * UTC time. Supports: (YYYY/YY).MM.DD hh:mm:ss.
 * The only recommended value order: Year -> Month -> Day -> hour -> minute -> second
 * OK: "YYYY.MM.DD", "YYYY-MM-DD", "YYYYMMDD_hhmmss".
 * Not OK: "DD-MM-YYYY", "MM-DD-YYYY".
 * @see formatDate
 */
const datePattern = "YYYY.MM.DD";

// ---------------------------------------------------------------------------------------------------------------------

if (typeof GM === "object" && typeof GM?.registerMenuCommand === "function") {
    void GM.registerMenuCommand("Show settings", showSettings);
}

const settings = loadSettings();
const xdl = await createXDownload();

if (verbose) {
    console.log("[ujs][settings]", settings);
}
if (debugPopup) {
    showSettings();
}

// ---------------------------------------------------------------------------------------------------------------------

const fetch = ujs_getGlobalFetch({verbose, strictTrackingProtectionFix: settings.strictTrackingProtectionFix});

/**
 * Returns a fetch function compatible with Firefox's Strict Tracking Protection
 * ("Enhanced Tracking Protection" - "Strict").
 * Fixes `TypeError: NetworkError when attempting to fetch resource.`.
 * @param {Object} [options]
 * @param {boolean} [options.verbose=false]
 * @param {boolean} [options.strictTrackingProtectionFix=true]
 * @returns {Function} A fetch function (either native or fixed for Firefox).
 */
function ujs_getGlobalFetch({verbose = false, strictTrackingProtectionFix = true} = {}) {
    // Note: `wrappedJSObject` is Firefox only object
    const hasWrappedFetch = isFirefoxUserscriptContext && typeof wrappedJSObject.fetch === "function";
    if (strictTrackingProtectionFix && hasWrappedFetch) {
        return function fixedFirefoxFetch(resource, init = {}) {
            verbose && console.log("[ujs][wrappedJSObject.fetch]", resource, init);
            if (init.headers instanceof Headers) {
                // `Headers` object is not allowed for structured cloning.
                init.headers = Object.fromEntries(init.headers.entries());
            }
            return wrappedJSObject.fetch(cloneInto(resource, document), cloneInto(init, document));
        };
    }
    return globalThis.fetch;
}

// ---------------------------------------------------------------------------------------------------------------------
// --- Features to execute --- //

const doNotPlayVideosAutomatically = false; // Hidden settings

function execFeaturesOnce() {
    settings.goFromMobileToMainSite         && Features.goFromMobileToMainSite();
    settings.addRequiredCSS                 && Features.addRequiredCSS();
    settings.hideSignUpBottomBarAndMessages && Features.hideSignUpBottomBarAndMessages(doNotPlayVideosAutomatically);
    settings.hideTrends                     && Features.hideTrends();
    settings.highlightVisitedLinks          && Features.highlightVisitedLinks();
    settings.hideLoginPopup                 && Features.hideLoginPopup();
    settings.cssRemoveMultimediaCarousel    && Features.cssRemoveMultimediaCarousel();
}
function execFeaturesImmediately() {
 // settings.expandSpoilers     && Features.expandSpoilers(); // 2025.08.08 // "Scan to confirm your age" popup
}
function execFeatures() {

 // settings.expandSpoilers     && Features.expandSpoilers(); // 2025.08.08 // "Scan to confirm your age" popup
    settings.hideSignUpSection  && Features.hideSignUpSection();
    settings.directLinks        && Features.directLinks();
    settings.handleTitle        && Features.handleTitle();
    settings.cssRemoveMultimediaCarousel && Features.markMultimediaLists();
}

// ---------------------------------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------------------------------
// --- Script runner --- //

(function starter(feats) {
    const {once, onChangeImmediate, onChange} = feats;

    once();
    xdl.scan(document);
    onChangeImmediate();
    const onChangeThrottled = throttle(onChange, 250);
    onChangeThrottled();

    const targetNode = document.querySelector("body");
    const observerOptions = {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["src", "poster", "data-href", "href", "data-testid", "data-engagement-action", "aria-label", "aria-pressed"],
    };
    const observer = new MutationObserver(callback);
    observer.observe(targetNode, observerOptions);

    function callback(mutationList, _observer) {
        xdl.changed(mutationList);
        if (mutationList.every(change => xdl.owns(change.target))) return;
        verbose && console.log("[ujs][mutationList]", mutationList);
        onChangeImmediate();
        onChangeThrottled();
    }
})({
    once: execFeaturesOnce,
    onChangeImmediate: execFeaturesImmediately,
    onChange: execFeatures
});

// ---------------------------------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------------------------------

function loadSettings() {
    const defaultSettings = {
        hideTrends: true,
        hideSignUpSection: false,
        hideSignUpBottomBarAndMessages: false,
        doNotPlayVideosAutomatically: false,
        goFromMobileToMainSite: false,

        highlightVisitedLinks: true,
        highlightOnlySpecialVisitedLinks: true,
        expandSpoilers: false,

        directLinks: true,
        handleTitle: true,

        imagesHandler: true,
        videoHandler: true,
        addRequiredCSS: true,

        hideLoginPopup: false,
        cssRemoveMultimediaCarousel: true,

        strictTrackingProtectionFix: true,
    };

    let savedSettings;
    try {
        savedSettings = JSON.parse(localStorage.getItem(StorageNames.settings)) || {};
    } catch (err) {
        console.error("[ujs][parse-settings]", err);
        localStorage.removeItem(StorageNames.settings);
        savedSettings = {};
    }
    savedSettings = Object.assign(defaultSettings, savedSettings);
    return savedSettings;
}
function showSettings() {
    closeSetting();
    if (window.scrollY > 0) {
        document.querySelector("html").classList.add("ujs-scroll-initial");
        document.body.classList.add("ujs-scrollbar-width-margin-right");
    }
    document.body.classList.add("ujs-no-scroll");

    const modalWrapperStyle = `
    color-scheme: light;
    width: 100%;
    height: 100%;
    position: fixed;
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 99999;
    backdrop-filter: blur(4px);
    background-color: rgba(255, 255, 255, 0.5);
  `;
    const modalSettingsStyle = `
    background-color: white;
    min-width: 280px;
    max-width: min(760px, 95vw);
    max-height: 90vh;
    overflow: auto;
    min-height: 320px;
    border: 1px solid darkgray;
    padding: 8px;
    box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
  `;
    const s = settings;
    const strictTrackingProtectionFixFFTitle = `Choose this if you use Firefox with "Enhanced Tracking Protection" set to "Strict".`;
    document.body.insertAdjacentHTML("afterbegin", `
  <div class="ujs-modal-wrapper" style="${modalWrapperStyle}">
      <div class="ujs-modal-settings" style="${modalSettingsStyle}">
          <fieldset>
              <legend>Optional</legend>
              <button type="button" class="xdl-open-naming">下载命名设置</button>
              <label title="WARNING: It may broke the login page, but it works fine if you logged in and want to hide 'Messages'"><input type="checkbox" ${s.hideSignUpBottomBarAndMessages ? "checked" : ""} name="hideSignUpBottomBarAndMessages">Hide <strike><b>Sign Up Bar</b> and</strike> <b>Messages</b> and <b>Cookies</b> (in the bottom). <span title="WARNING: It may broke the login page!">(beta)</span><br/></label>
              <label><input type="checkbox" ${s.hideTrends ? "checked" : ""} name="hideTrends">Hide <b>Trends</b> (in the right column)*<br/></label>
              <label hidden><input type="checkbox" ${s.doNotPlayVideosAutomatically ? "checked" : ""} name="doNotPlayVideosAutomatically">Do <i>Not</i> Play Videos Automatically</b><br/></label>
              <label hidden><input type="checkbox" ${s.goFromMobileToMainSite ? "checked" : ""} name="goFromMobileToMainSite">Redirect from Mobile version (beta)<br/></label>
          </fieldset>
          <fieldset>
              <legend>Recommended</legend>
              <label><input type="checkbox" ${s.highlightVisitedLinks ? "checked" : ""} name="highlightVisitedLinks">Highlight Visited Links<br/></label>
              <label title="In most cases absolute links are 3rd-party links"><input type="checkbox" ${s.highlightOnlySpecialVisitedLinks ? "checked" : ""} name="highlightOnlySpecialVisitedLinks">Highlight Only Absolute Visited Links<br/></label>
          </fieldset>
          <fieldset>
              <legend>Highly Recommended</legend>
              <label><input type="checkbox" ${s.cssRemoveMultimediaCarousel ? "checked" : ""} name="cssRemoveMultimediaCarousel">Remove <b>Carousel</b> for multimedia tweets<br/></label>
              <label><input type="checkbox" ${s.directLinks ? "checked" : ""} name="directLinks">Direct Links</label><br/>
              <label><input type="checkbox" ${s.handleTitle ? "checked" : ""} name="handleTitle">Enchance Title*<br/></label>
          </fieldset>
          <fieldset ${isFirefox ? '': 'style="display: none"'}>
              <legend>Firefox only</legend>
              <label title='${strictTrackingProtectionFixFFTitle}'><input type="checkbox" ${s.strictTrackingProtectionFix ? "checked" : ""} name="strictTrackingProtectionFix">Strict Tracking Protection Fix<br/></label>
          </fieldset>
          <fieldset>
              <legend>Main</legend>
              <label><input type="checkbox" ${s.imagesHandler ? "checked" : ""} name="imagesHandler">Image Download Button<br/></label>
              <label><input type="checkbox" ${s.videoHandler ? "checked" : ""} name="videoHandler">Video Download Button<br/></label>
              <label hidden><input type="checkbox" ${s.addRequiredCSS ? "checked" : ""} name="addRequiredCSS">Add Required CSS*<br/></label><!-- * Only for the image download button in /photo/1 mode -->
          </fieldset>
          <fieldset>
              <legend title="Outdated due to Twitter's updates, or impossible to reimplement">Outdated</legend>
              <strike>

              <label><input type="checkbox" ${s.hideSignUpSection ? "checked" : ""} name="hideSignUpSection">Hide <b title='"New to Twitter?" (If yoy are not logged in)'>Sign Up</b> section (in the right column)*<br/></label>
              <label title="Hides the modal login pop up. Useful if you have no account. \nWARNING: Currently it will close any popup, not only the login one.\nIt's recommended to use only if you do not have an account to hide the annoiyng login popup."><input type="checkbox" ${s.hideLoginPopup ? "checked" : ""} name="hideLoginPopup">Hide <strike>Login</strike> Popups. (beta)<br/></label>
              <label title="Note: since the recent update the most NSFW spoilers are impossible to expand without an account"><input type="checkbox" ${s.expandSpoilers ? "checked" : ""} name="expandSpoilers">Expand Spoilers (if possible)*<br/></label>

              </strike>
          </fieldset>
          <hr>
          <div style="display: flex; justify-content: space-around;">
              <div>
                History:
                <button class="ujs-reload-export-button" style="padding: 5px" >Export</button>
                <button class="ujs-reload-import-button" style="padding: 5px" >Import</button>
                <button class="ujs-reload-merge-button"  style="padding: 5px" >Merge</button>
              </div>
              <div>
                <button class="ujs-reload-setting-button" style="padding: 5px" title="Reload the web page to apply changes">Reload page</button>
                <button class="ujs-close-setting-button" style="padding: 5px" title="Just close this popup.\nNote: You need to reload the web page to apply changes.">Close popup</button>
              </div>
          </div>
          <hr>
          <h4 style="margin: 0; padding-left: 8px; color: #444;">Notes:</h4>
          <ul style="margin: 2px; padding-left: 16px; color: #444;">
            <li><b>Reload the page</b> to apply changes.</li>
            <li><b>*</b>-marked settings are language dependent. Currently, the follow languages are supported:<br/> "en", "ru", "es", "zh", "ja".</li>
            <li hidden>The extension downloads only from twitter.com, not from <b>mobile</b>.twitter.com</li>
          </ul>
      </div>
  </div>`);

    async function onDone(button) {
        button.classList.remove("ujs-btn-error");
        button.classList.add("ujs-btn-done");
        await sleep(900);
        button.classList.remove("ujs-btn-done");
    }
    async function onError(button, err) {
        button.classList.remove("ujs-btn-done");
        button.classList.add("ujs-btn-error");
        button.title = err.message;
        await sleep(1800);
        button.classList.remove("ujs-btn-error");
    }

    document.querySelector(".xdl-open-naming").addEventListener("click", () => { closeSetting(); xdl.showSettings(); });

    const exportButton = document.querySelector("body > .ujs-modal-wrapper .ujs-reload-export-button");
    const importButton = document.querySelector("body > .ujs-modal-wrapper .ujs-reload-import-button");
    const mergeButton  = document.querySelector("body > .ujs-modal-wrapper .ujs-reload-merge-button");

    exportButton.addEventListener("click", (event) => {
        const button = event.currentTarget;
        historyHelper.exportHistory(() => onDone(button));
    });
    sleep(50).then(() => {
        const infoObj = getStoreInfo();
        exportButton.title = Object.entries(infoObj).reduce((acc, [key, value]) => {
            acc += `${key}: ${value}\n`;
            return acc;
        }, "");
    });

    importButton.addEventListener("click", (event) => {
        const button = event.currentTarget;
        historyHelper.importHistory(
            () => onDone(button),
            (err) => onError(button, err)
        );
    });
    mergeButton.addEventListener("click", (event) => {
        const button = event.currentTarget;
        historyHelper.mergeHistory(
            () => onDone(button),
            (err) => onError(button, err)
        );
    });

    document.querySelector("body > .ujs-modal-wrapper .ujs-reload-setting-button").addEventListener("click", () => {
        location.reload();
    });

    const checkboxList = document.querySelectorAll("body > .ujs-modal-wrapper input[type=checkbox], body > .ujs-modal-wrapper input[type=radio]");
    checkboxList.forEach(checkbox => {
        checkbox.addEventListener("change", saveSetting);
    });

    document.querySelector("body > .ujs-modal-wrapper .ujs-close-setting-button").addEventListener("click", closeSetting);

    function saveSetting() {
        const entries = [...document.querySelectorAll("body > .ujs-modal-wrapper input[type=checkbox]")]
            .map(checkbox => [checkbox.name, checkbox.checked]);
        const radioEntries = [...document.querySelectorAll("body > .ujs-modal-wrapper input[type=radio]")]
            .map(checkbox => [checkbox.value, checkbox.checked])
        const settings = Object.fromEntries([entries, radioEntries].flat());
        // verbose && console.log("[ujs][save-settings]", settings);
        localStorage.setItem(StorageNames.settings, JSON.stringify(settings));
    }

    function closeSetting() {
        document.body.classList.remove("ujs-no-scroll");
        document.body.classList.remove("ujs-scrollbar-width-margin-right");
        document.querySelector("html").classList.remove("ujs-scroll-initial");
        document.querySelector("body > .ujs-modal-wrapper")?.remove();
    }


}

// ---------------------------------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------------------------------
// --- Twitter Specific code --- //

function getLocalStorages() {
    const downloadedImages        = new LS(StorageNames.downloadedImageNames);
    const downloadedImageTweetIds = new LS(StorageNames.downloadedImageTweetIds);
    const downloadedVideoTweetIds = new LS(StorageNames.downloadedVideoTweetIds);

    // --- That to use for the image history --- //
    /** @type {"TWEET_ID" | "IMAGE_NAME"} */
    const imagesHistoryBy = LS.getItem(StorageNames.settingsImageHistoryBy, "IMAGE_NAME"); // Hidden settings
    // With "TWEET_ID" downloading of 1 image of 4 will mark all 4 images as "already downloaded"
    // on the next time when the tweet will appear.
    // "IMAGE_NAME" will count each image of a tweet, but it will take more data to store.

    return {
        downloadedImages,
        downloadedImageTweetIds,
        downloadedVideoTweetIds,
        imagesHistoryBy,
    };
}


// ---------------------------------------------------------------------------------------------------------------------
// --- Twitter.Features --- //
function hoistFeatures() {
    class Btn {
        static error({btn, err, text = ""}) {
            btn.dataset.warning = text ? `${text}\n${err.message}` : err.message;
            btn.title = btn.dataset.warning;
            return err;
        }
        static warning({btn, text}) { btn.dataset.warning = text; }
        static connectionWaiting(btn) { btn.title = "正在获取媒体…"; }
        static getOnProgress(btn) {
            return ({loaded, total}) => {
                btn.title = total ? `正在获取：${formatSizeWinLike(loaded)} / ${formatSizeWinLike(total)}` : `正在获取：${formatSizeWinLike(loaded)}`;
            };
        }
    }

    class ImageHistory {
        static _getImageNameFromUrl(url) {
            const _url = new URL(url);
            const {filename} = (_url.origin + _url.pathname).match(/(?<filename>[^\/]+$)/).groups;
            return filename.match(/^[^.]+/)[0]; // remove extension
        }
        static isDownloaded({id, url}) {
            if (imagesHistoryBy === "TWEET_ID") {
                return downloadedImageTweetIds.hasItem(id);
            } else if (imagesHistoryBy === "IMAGE_NAME") {
                const name = ImageHistory._getImageNameFromUrl(url);
                return downloadedImages.hasItem(name);
            }
        }
        static async markDownloaded({id, url}) {
            if (imagesHistoryBy === "TWEET_ID") {
                await downloadedImageTweetIds.pushItem(id);
            } else if (imagesHistoryBy === "IMAGE_NAME") {
                const name = ImageHistory._getImageNameFromUrl(url);
                await downloadedImages.pushItem(name);
            }
        }
    }

    class VideoHistory {
        static _getHistoryId(tweetId, videoIndex) {
            return videoIndex /* not 0 */ ? tweetId + "-" + videoIndex : tweetId;
        }
        static isDownloaded({tweetId, videoIndex = 0} = {}) {
            return downloadedVideoTweetIds.hasItem(this._getHistoryId(tweetId, videoIndex));
        }
        static async markDownloaded({tweetId, videoIndex}) {
            await downloadedVideoTweetIds.pushItem(this._getHistoryId(tweetId, videoIndex));
        }
    }

    class Core {
        static hasHistory(media) {
            return media.type === "video"
                ? VideoHistory.isDownloaded({tweetId: media.tweet_id, videoIndex: media.type_index})
                : ImageHistory.isDownloaded({id: media.tweet_id, url: media.download_url});
        }
        static async downloadEntry(media, btn) {
            if (!media.download_url) throw new Error("该媒体没有可用的原图或 MP4 下载地址。");
            if (media.download_url.includes("/profile_banners/")) return Core._downloadBanner(media.download_url, btn);
            if (media.type === "video") return Core._downloadVideoMediaEntry(media, btn, media.tweet_id);
            return Core._downloadPhotoMediaEntry(media.tweet_id, media.screen_name, media.download_url, btn, media);
        }

        static async _downloadBanner(url, btn) { // Banner/Background // todo: catch the error // add progress
            const managed = xdl.useDownloadTasks();
            const resource = await fetchResource(url, undefined, managed);
            Core._verifyResource(resource, url);

            const username = location.pathname.slice(1).split("/")[0];
            const {
                id, seconds, res
            } = url.match(/(?<=\/profile_banners\/)(?<id>\d+)\/(?<seconds>\d+)\/(?<res>\d+x\d+)/)?.groups || {};
            // https://pbs.twimg.com/profile_banners/34743251/1596331248/1500x500

            const filename = xdl.filename({screen_name: username, tweet_id: "", type: "photo", created_at: Number(seconds) * 1000}, resource);
            await xdl.saveMedia(resource, filename, url, managed);

            return {sample: false};
        }

        static async _downloadPhotoMediaEntry(id, author, url, btn, media = {}) {
            const managed = xdl.useDownloadTasks();
            const onProgress = Btn.getOnProgress(btn);

            const originals = ["orig", "4096x4096"];
            const samples = ["large", "medium", "900x900", "small", "360x360", /*"240x240", "120x120", "tiny"*/];
            let isSample = false;
            const previewSize = new URL(url).searchParams.get("name");
            if (!samples.includes(previewSize)) {
                samples.push(previewSize);
            }

            function handleImgUrl(url) {
                const urlObj = new URL(url);
                if (originals.length) {
                    urlObj.searchParams.set("name", originals.shift());
                } else if (samples.length) {
                    isSample = true;
                    urlObj.searchParams.set("name", samples.shift());
                } else {
                    throw new Error("All fallback URLs are failed to download.");
                }
                if (urlObj.searchParams.get("format") === "webp") {
                    urlObj.searchParams.set("format", "jpg");
                }
                const urlStr = urlObj.toString();
                verbose && console.log("[ujs][handleImgUrl][url]", urlStr);
                return urlStr;
            }

            let currentUrl = url;

            async function safeFetchResource(urlStr) {
                while (true) {
                    const newUrl = handleImgUrl(urlStr);
                    currentUrl = newUrl;
                    try {
                        const result = await fetchResource(newUrl, onProgress, managed);
                        return result;
                    } catch (err) {
                        const alternate = new URL(newUrl);
                        if (err.status === 404 && alternate.searchParams.get("name") === "orig" && alternate.searchParams.get("format") === "jpg") {
                            alternate.searchParams.set("format", "png");
                            try {
                                const result = await fetchResource(alternate.href, onProgress, managed);
                                currentUrl = alternate.href;
                                return result;
                            } catch (_) { /* Continue through the original-size and preview fallbacks. */ }
                        }
                        if (!originals.length) {
                            Btn.warning({btn, text: "原图不可用，正在尝试其他尺寸。"});
                        }
                        if (!samples.length) {
                            throw Btn.error({btn, err, text: "所有图片尺寸均下载失败。"});
                        }
                    }
                }
            }

            Btn.connectionWaiting(btn);
            const resource = await safeFetchResource(currentUrl);
            Core._verifyResource(resource, currentUrl);

            const filename = xdl.filename({ ...media, screen_name: author, tweet_id: id, type: "photo" }, {...resource, sample: isSample});
            await xdl.saveMedia(resource, filename, currentUrl, managed);

            if (!isSample) await ImageHistory.markDownloaded({id, url: currentUrl});
            return {sample: isSample};
        }

        static async _downloadVideoMediaEntry(mediaEntry, btn, id /* of original tweet */) {
            const managed = xdl.useDownloadTasks();
            if (!mediaEntry) {
                throw new Error("No mediaEntry found");
            }
            const {
                tweet_id:     videoTweetId,
                download_url: url,
                type_index:   videoIndex,
            } = mediaEntry;
            if (!url) {
                throw new Error("No video URL found");
            }

            async function fetchResourceErrWrap(url, onProgress) {
                try {
                    return await fetchResource(url, onProgress, managed);
                } catch (err) {
                    err.message = "Video download failed.{ffHint}\n" + err.message;
                    throw err;
                }
            }

            const onProgress = Btn.getOnProgress(btn);
            Btn.connectionWaiting(btn);
            const resource = await fetchResourceErrWrap(url, onProgress);
            Core._verifyResource(resource, url);

            const filename = xdl.filename(mediaEntry, resource);
            await xdl.saveMedia(resource, filename, url, managed);

            await VideoHistory.markDownloaded({tweetId: videoTweetId, videoIndex});
            return {sample: false};
        }

        static _verifyResource({blob, contentType}, url) {
            const type = blob?.type || contentType;
            if (type && !/^(image|video)\//.test(type)) throw new Error("服务器未返回图片或视频：" + url);
            if (blob && !blob.size) {
                throw new Error("Zero size blob: " + url);
            }
        }

        static addRequiredCSS() {
            const code = getUserScriptCSS();
            addCSS(code);
        }

    }

    class Features extends Core {
        // it depends on `directLinks()` use only it after `directLinks()` // todo: handleTitleNew
        static handleTitle(title) {

            if (!I18N.QUOTES) { // Unsupported lang, no QUOTES, ON_TWITTER, TWITTER constants
                return;
            }

            // Handle only an opened tweet
            if (!location.href.match(/(twitter|x)\.com\/[^\/]+\/status\/\d+/)) {
                return;
            }

            let titleText = title || document.title;
            if (titleText === Features.lastHandledTitle) {
                return;
            }
            Features.originalTitle = titleText;

            const [OPEN_QUOTE, CLOSE_QUOTE] = I18N.QUOTES;
            const urlsToReplace = [
                ...titleText.matchAll(new RegExp(`https:\\/\\/t\\.co\\/[^ ${CLOSE_QUOTE}]+`, "g"))
            ].map(el => el[0]);
            // the last one may be the URL to the tweet // or to an embedded shared URL

            const map = new Map();
            const anchors = document.querySelectorAll(`a[data-redirect^="https://t.co/"]`);
            for (const anchor of anchors) {
                if (urlsToReplace.includes(anchor.dataset.redirect)) {
                    map.set(anchor.dataset.redirect, anchor.href);
                }
            }

            const lastUrl = urlsToReplace.slice(-1)[0];
            let lastUrlIsAttachment = false;
            let attachmentDescription = "";
            if (!map.has(lastUrl)) {
                const a = document.querySelector(`a[href="${lastUrl}?amp=1"]`);
                if (a) {
                    lastUrlIsAttachment = true;
                    attachmentDescription = document.querySelectorAll(`a[href="${lastUrl}?amp=1"]`)[1].innerText;
                    attachmentDescription = attachmentDescription.replaceAll("\n", " — ");
                }
            }

            for (const [key, value] of map.entries()) {
                titleText = titleText.replaceAll(key, value + ` (${key})`);
            }

            titleText = titleText.replace(new RegExp(`${I18N.ON_TWITTER}(?= ${OPEN_QUOTE})`), ":");
            titleText = titleText.replace(new RegExp(`(?<=${CLOSE_QUOTE}) \\\/ ${I18N.TWITTER}$`), "");
            if (!lastUrlIsAttachment) {
                const regExp = new RegExp(`(?<short> https:\\/\\/t\\.co\\/.{6,14})${CLOSE_QUOTE}$`);
                titleText = titleText.replace(regExp, (match, p1, p2, offset, string) => `${CLOSE_QUOTE} —${p1}`);
            } else {
                titleText = titleText.replace(lastUrl, `${lastUrl} (${attachmentDescription})`);
            }
            document.title = titleText; // Note: some characters will be removed automatically (`\n`, extra spaces)
            Features.lastHandledTitle = document.title;
        }
        static lastHandledTitle = "";
        static originalTitle = "";

        static profileUrlCache = new Map();
        static async directLinks() {
            verbose && console.log("[ujs][directLinks]");
            const hasHttp = url => Boolean(url.match(/^https?:\/\//));
            const anchors = xpathAll(`.//a[starts-with(@href, "https://t.co/") and @dir="ltr" and child::span and not(@data-handled)]`);
            for (const anchor of anchors) {
                const redirectUrl = new URL(anchor.href);
                const shortUrl = redirectUrl.origin + redirectUrl.pathname; // remove "?amp=1"

                const hrefAttr = anchor.getAttribute("href");
                verbose && console.log("[ujs][directLinks]", {hrefAttr, redirectUrl_href: redirectUrl.href, shortUrl});

                anchor.dataset.redirect = shortUrl;
                anchor.dataset.handled = "true";
                anchor.rel = "nofollow noopener noreferrer";

                if (Features.profileUrlCache.has(shortUrl)) {
                    anchor.href = Features.profileUrlCache.get(shortUrl);
                    continue;
                }

                const nodes = xpathAll(`.//span[text() != "…"] | ./text()`, anchor);
                let url = nodes.map(node => node.textContent).join("");

                const doubleProtocolPrefix = url.match(/(?<dup>^https?:\/\/)(?=https?:)/)?.groups.dup;
                if (doubleProtocolPrefix) {
                    url = url.slice(doubleProtocolPrefix.length);
                    const span = anchor.querySelector(`[aria-hidden="true"]`);
                    if (hasHttp(span.textContent)) { // Fix Twitter's bug related to text copying
                        span.style = "display: none;";
                    }
                }

                anchor.href = url;

                if (anchor.dataset?.testid === "UserUrl") {
                    const href = anchor.getAttribute("href");
                    const profileUrl = hasHttp(href) ? href : "https://" + href;
                    anchor.href = profileUrl;
                    verbose && console.log("[ujs][directLinks][profileUrl]", profileUrl);

                    // Restore if URL's text content is too long
                    if (anchor.textContent.endsWith("…")) {
                        anchor.href = shortUrl;

                        try {
                            const author = location.pathname.slice(1).match(/[^\/]+/)[0];
                            const expanded_url = await API.getUserInfo(author); // todo: make lazy
                            anchor.href = expanded_url;
                            Features.profileUrlCache.set(shortUrl, expanded_url);
                        } catch (err) {
                            verbose && console.error("[ujs]", err);
                        }
                    }
                }
            }
            if (anchors.length) {
                Features.handleTitle(Features.originalTitle);
            }
        }

        // Do NOT throttle it
        static expandSpoilers() {
            const main = document.querySelector("main[role=main]");
            if (!main) {
                return;
            }

            if (!I18N.YES_VIEW_PROFILE) { // Unsupported lang, no YES_VIEW_PROFILE, SHOW_NUDITY, VIEW constants
                return;
            }

            const a = main.querySelectorAll("[data-testid=primaryColumn] [role=button]");
            if (a) {
                const elems = [...a];
                const button = elems.find(el => el.textContent === I18N.YES_VIEW_PROFILE);
                if (button) {
                    button.click();
                }

                // "Content warning: Nudity"
                // "The Tweet author flagged this Tweet as showing sensitive content."
                // "Show"
                const buttonShow = elems.find(el => el.textContent === I18N.SHOW_NUDITY);
                if (buttonShow) {
                    // const verifying = a.previousSibling.textContent.includes("Nudity"); // todo?
                    // if (verifying) {
                    buttonShow.click();
                    // }
                }
            }

            // todo: expand spoiler commentary in photo view mode (.../photo/1)
            const b = main.querySelectorAll("article [role=presentation] div[role=button]");
            if (b) {
                const elems = [...b];
                const buttons = elems.filter(el => el.textContent === I18N.VIEW);
                if (buttons.length) {
                    buttons.forEach(el => el.click());
                }
            }
        }

        static hideSignUpSection() { // "New to Twitter?"
            if (!I18N.SIGNUP) {// Unsupported lang, no SIGNUP constant
                return;
            }
            const elem = document.querySelector(`section[aria-label="${I18N.SIGNUP}"][role=region]`);
            if (elem) {
                elem.parentElement.classList.add("ujs-hidden");
            }
        }

        // Call it once.
        // "Don’t miss what’s happening" if you are not logged in.
        // It looks that `#layers` is used only for this bar.
        static hideSignUpBottomBarAndMessages(doNotPlayVideosAutomatically) {
            if (doNotPlayVideosAutomatically) {
                addCSS(`
                    #layers > div:nth-child(1) {
                        display: none;
                    }
                `);
            } else {
                addCSS(`
                    #layers > div:nth-child(1) {
                        height: 1px;
                        opacity: 0;
                    }
                `);
            }
            // "Did someone say … cookies?" // fix invisible bottom bar
            addCSS(`[data-testid="BottomBar"] {
                pointer-events: none;
            }`);
        }

        // "Trends for you"
        static hideTrends() {
            if (!I18N.TRENDS) { // Unsupported lang, no TRENDS constant
                return;
            }
            addCSS(`
                [aria-label="${I18N.TRENDS}"]
                {
                    display: none;
                }
            `);
        }

        static highlightVisitedLinks() {
            if (settings.highlightOnlySpecialVisitedLinks) {
                addCSS(`
                    a[href^="http"]:visited {
                        color: darkorange !important;
                    }
                `);
                return;
            }
            addCSS(`
                a:visited {
                    color: darkorange !important;
                }
            `);
        }

        static cssRemoveMultimediaCarousel() {
            addCSS(`
                [role="article"] [data-testid="ScrollSnap-List"] {
                  display: grid;
                  grid-template-columns: repeat(2, 1fr);
                  grid-auto-flow: row;
                  grid-auto-rows: minmax(180px, auto);
                  align-content: initial;
                  gap: 2px;
                }

                /* stretch first item full-width when count is odd, except for exactly 3 items */
                [role="article"] [data-testid="ScrollSnap-List"] > *:first-child:nth-last-child(odd):not(:nth-last-child(3)) {
                  grid-column: 1 / -1;
                }

                /* when exactly 3 items — stretch the first one full-height instead */
                [role="article"] [data-testid="ScrollSnap-List"] > *:first-child:nth-last-child(3) {
                  grid-row: 1 / 3;
                  grid-column: 1 / 2;
                }

                [role="article"] [data-testid="ScrollSnap-List"] [data-testid="tweetPhoto"] > div {
                    position: absolute;
                    top:    0px;
                    bottom: 0px;
                    right:  0px;
                    left:   0px;
                }

                /* hide carousel arrows, grid has no horizontal scroll */
                [role="article"] [data-testid="ScrollSnap-prevButtonWrapper"],
                [role="article"] [data-testid="ScrollSnap-nextButtonWrapper"] {
                    display: none !important;
                }

                /* only when more than 4 media (attribute is set by markMultimediaLists) */
                [role="article"] [data-testid="ScrollSnap-List"][data-ujs-many] {
                    overflow-y: scroll;
                    overflow-x: hidden;
                    scrollbar-width: thin;
                    scrollbar-color: rgba(128, 128, 128, 0.7) transparent;
                    margin-left: 0 !important;
                    margin-right: 0 !important;
                    padding-left: 0 !important;
                    padding-right: 0 !important;
                }
                [role="article"] [data-testid="ScrollSnap-List"][data-ujs-many]::-webkit-scrollbar {
                    display: block;
                    width: 8px;
                    height: 8px;
                }
                [role="article"] [data-testid="ScrollSnap-List"][data-ujs-many]::-webkit-scrollbar-track {
                    background: transparent;
                }
                [role="article"] [data-testid="ScrollSnap-List"][data-ujs-many]::-webkit-scrollbar-thumb {
                    background: rgba(128, 128, 128, 0.7);
                    border-radius: 4px;
                }
            `);
        }
        static markMultimediaLists() {
            const lists = document.querySelectorAll("[role=\"article\"] [data-testid=\"ScrollSnap-List\"]");
            for (const list of lists) {
                const many = list.children.length > 4;
                if (many !== list.hasAttribute("data-ujs-many")) {
                    list.toggleAttribute("data-ujs-many", many);
                }
            }
        }


        // todo split to two methods
        // todo fix it, currently it works questionably
        // not tested with non eng languages
        static footerHandled = false;
        static hideAndMoveFooter() { // "Terms of Service   Privacy Policy   Cookie Policy"
            let footer = document.querySelector(`main[role=main] nav[aria-label=${I18N.FOOTER}][role=navigation]`);
            const nav  = document.querySelector("nav[aria-label=Primary][role=navigation]"); // I18N."Primary" [?]

            if (footer) {
                footer = footer.parentNode;
                const separatorLine = footer.previousSibling;

                if (Features.footerHandled) {
                    footer.remove();
                    separatorLine.remove();
                    return;
                }

                nav.append(separatorLine);
                nav.append(footer);
                footer.classList.add("ujs-show-on-hover");
                separatorLine.classList.add("ujs-show-on-hover");

                Features.footerHandled = true;
            }
        }

        static hideLoginPopup() { // When you are not logged in
            const targetNode = document.querySelector("html");
            const observerOptions = {
                attributes: true,
            };
            const observer = new MutationObserver(callback);
            observer.observe(targetNode, observerOptions);

            function callback(mutationList, _observer) {
                const html = document.querySelector("html");
                verbose && console.log("[ujs][hideLoginPopup][mutationList]", mutationList);
                // overflow-y: scroll; overscroll-behavior-y: none; font-size: 15px;                     // default
                // overflow: hidden; overscroll-behavior-y: none; font-size: 15px; margin-right: 15px;   // popup
                if (html.style["overflow"] === "hidden") {
                    html.style["overflow"] = "";
                    html.style["overflow-y"] = "scroll";
                    html.style["margin-right"] = "";
                }
                const popup = document.querySelector(`#layers div[data-testid="sheetDialog"]`);
                if (popup) {
                    popup.closest(`div[role="dialog"]`).remove();
                    verbose && (document.title = "⚒" + document.title);
                    // observer.disconnect();
                }
            }
        }

        static goFromMobileToMainSite() { // uncompleted
            if (location.href.startsWith("https://mobile.twitter.com/")) {
                location.href = location.href.replace("https://mobile.twitter.com/", "https://twitter.com/");
            }
            // TODO: add #redirected, remove by timer // to prevent a potential infinity loop
        }
    }

    return Features;
}

function getStoreInfo() {
    const resultObj = {
        total: 0
    };
    for (const [name, lsKey] of Object.entries(StorageNames)) {
        const valueStr = localStorage.getItem(lsKey);
        if (valueStr) {
            try {
                const value = JSON.parse(valueStr);
                if (Array.isArray(value)) {
                    const size = new Set(value).size;
                    resultObj[name] = size;
                    resultObj.total += size;
                }
            } catch (err) {
                // ...
            }
        }
    }
    return resultObj;
}

// --- Twitter.RequiredCSS --- //
function getUserScriptCSS() {
    const labelText = I18N.IMAGE || "Image";

    // By default, the scroll is shown all time, since <html style="overflow-y: scroll;>,
    // so it works — no need to use `getScrollbarWidth` function from SO (13382516).
    const scrollbarWidth = window.innerWidth - document.body.offsetWidth;

    // language=CSS
    const cssText = `
.ujs-modal-wrapper .ujs-modal-settings {
  color: black;
}
.ujs-hidden {
    display: none;
}
.ujs-no-scroll {
    overflow-y: hidden;
}
.ujs-scroll-initial {
    overflow-y: initial!important;
}
.ujs-scrollbar-width-margin-right {
    margin-right: ${scrollbarWidth}px;
}

.ujs-modal-settings fieldset {
    border: 1px solid grey;
    margin: 1px;
    padding: 4px;
    border-radius: 2px;
}
.ujs-modal-settings fieldset input {
    margin: 4px;
}
.ujs-modal-settings hr {
    margin: 4px;
    color: grey;
}
.ujs-modal-settings button {
    border: 1px solid grey;
    border-radius: 2px;
}
.ujs-modal-settings button {
    background-color: #FFF;
}
.ujs-modal-settings button:hover {
    background-color: #EEE;
}
.ujs-modal-settings button:active {
    background-color: #DDD;
}


`;
    return cssText.trimStart();
}

/*
Features depend on:

addRequiredCSS:     IMAGE

expandSpoilers:     YES_VIEW_PROFILE, SHOW_NUDITY, VIEW
handleTitle:        QUOTES,           ON_TWITTER,  TWITTER
hideSignUpSection:  SIGNUP
hideTrends:         TRENDS

[unused]
hideAndMoveFooter:  FOOTER
*/

// --- Twitter.LangConstants --- //
function getLanguageConstants() { // todo: "de", "fr"
    const defaultQuotes = [`"`, `"`];

    const SUPPORTED_LANGUAGES = ["en",                     "ru",                     "es",                                 "zh",               "ja",                       ];

    // texts
    const VIEW                = ["View",                   "Посмотреть",             "Ver",                                "查看",             "表示",                      ];
    const YES_VIEW_PROFILE    = ["Yes, view profile",      "Да, посмотреть профиль", "Sí, ver perfil",                     "是，查看个人资料",   "プロフィールを表示する",       ];
    const SHOW_NUDITY         = ["Show",                   "Показать",               "Mostrar",                            "显示",              "表示",                     ];

    // aria-label texts
    const IMAGE               = ["Image",                  "Изображение",            "Imagen",                             "图像",              "画像",                     ];
    const SIGNUP              = ["Sign up",                "Зарегистрироваться",     "Regístrate",                         "注册",             "アカウント作成",              ];
    const TRENDS              = ["Timeline: Trending now", "Лента: Актуальные темы", "Cronología: Tendencias del momento", "时间线：当前趋势",   "タイムライン: トレンド",       ];
    const FOOTER              = ["Footer",                 "Нижний колонтитул",      "Pie de página",                      "页脚",             "フッター",                   ];

    // document.title "{AUTHOR}{ON_TWITTER} {QUOTES[0]}{TEXT}{QUOTES[1]} / {TWITTER}"
    const QUOTES              = [defaultQuotes,            [`«`, `»`],               defaultQuotes,                        defaultQuotes,      [`「`, `」`],                ];
    const ON_TWITTER          = [" on X:",                  " в X:",                 " en X:",                             " 在 X:",            "さんはXを使っています", ];
    const TWITTER             = ["X",                       "X",                      "X",                                  "X",                 "X",                  ];

    const lang = document.querySelector("html").getAttribute("lang");
    const langIndex = SUPPORTED_LANGUAGES.indexOf(lang);

    return {
        SUPPORTED_LANGUAGES,
        VIEW: VIEW[langIndex],
        YES_VIEW_PROFILE: YES_VIEW_PROFILE[langIndex],
        SHOW_NUDITY: SHOW_NUDITY[langIndex],
        IMAGE: IMAGE[langIndex],
        SIGNUP: SIGNUP[langIndex],
        TRENDS: TRENDS[langIndex],
        FOOTER: FOOTER[langIndex],
        QUOTES: QUOTES[langIndex],
        ON_TWITTER: ON_TWITTER[langIndex],
        TWITTER: TWITTER[langIndex],
    }
}

// --- Twitter.API --- //
function hoistAPI() {
    class API {
        static guestToken = getCookie("gt");
        static get csrfToken() { return getCookie("ct0"); }  // todo: lazy — not available at the first run
        // Guest/Suspended account Bearer token
        static guestAuthorization = "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

        // Seems to be outdated at 2022.05
        static async _requestBearerToken() {
            const scriptSrc = [...document.querySelectorAll("script")]
                .find(el => el.src.match(/https:\/\/abs\.twimg\.com\/responsive-web\/client-web\/main[\w.]*\.js/)).src;

            let text;
            try {
                text = await (await fetch(scriptSrc)).text();
            } catch (err) {
                /* verbose && */ console.error("[ujs][_requestBearerToken][scriptSrc]", scriptSrc);
                /* verbose && */ console.error("[ujs][_requestBearerToken]", err);
                throw err;
            }

            const authorizationKey = text.match(/(?<=")AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D.+?(?=")/)[0];
            const authorization = `Bearer ${authorizationKey}`;

            return authorization;
        }

        static async getAuthorization() {
            if (!API.authorization) {
                API.authorization = await API._requestBearerToken();
            }
            return API.authorization;
        }

        static requestCache = new Map();
        static vacuumCache() {
            if (API.requestCache.size > 16) {
                API.requestCache.delete(API.requestCache.keys().next().value);
            }
        }

        static async apiRequest(url, {fresh = false} = {}) {
            const _url = url.toString();
            verbose && console.log("[ujs][apiRequest]", _url);

            if (!fresh && API.requestCache.has(_url)) {
                verbose && console.log("[ujs][apiRequest] Use cached API request", _url);
                return API.requestCache.get(_url);
            }

            // Hm... it is always the same. Even for a logged user.
            // const authorization = API.guestToken ? API.guestAuthorization : await API.getAuthorization();
            const authorization = API.guestAuthorization;

            // for debug
            verbose && sessionStorage.setItem("guestAuthorization", API.guestAuthorization);
            verbose && sessionStorage.setItem("authorization", API.authorization);
            verbose && sessionStorage.setItem("x-csrf-token", API.csrfToken);
            verbose && sessionStorage.setItem("x-guest-token", API.guestToken);

            const headers = new Headers({
                authorization,
                ...(API.csrfToken ? {"x-csrf-token": API.csrfToken} : {}),
                "x-twitter-client-language": "en",
                "x-twitter-active-user": "yes",
             // "x-client-transaction-id": "", // todo?
                "content-type": "application/json",
            });
            if (API.guestToken) {
                headers.append("x-guest-token", API.guestToken);
            } else { // may be skipped
                headers.append("x-twitter-auth-type", "OAuth2Session");
            }

            let json;
            try {
                const response = await fetch(_url, {headers});
                if (!response.ok) throw new Error(`媒体接口 HTTP ${response.status}${response.status === 429 ? "：请求过于频繁，请稍后重试。" : "：请检查登录状态后重试。"}`);
                json = await response.json();
                if (response.ok) {
                    verbose && console.log("[ujs][apiRequest]", "Cache API request", _url);
                    API.vacuumCache();
                    API.requestCache.set(_url, json);
                }
            } catch (err) {
                /* verbose && */ console.error("[ujs][apiRequest]", _url);
                /* verbose && */ console.error("[ujs][apiRequest]", err);
                throw err;
            }

            verbose && console.log("[ujs][apiRequest][json]", JSON.stringify(json, null, " "));
            // 429 - [{code: 88, message: "Rate limit exceeded"}] — for suspended accounts

            return json;
        }

        // Current Jetfuel operation IDs and transaction helper, verified against the
        // deployed client on 2026-12-10. Run the helper in the page's module realm so
        // it reuses X's initialized transaction generator instead of rebuilding it.
        static interactionTransaction(url) {
            return new Promise((resolve, reject) => {
                const eventName = "xdl-transaction-" + crypto.randomUUID();
                const script = document.createElement("script");
                script.type = "module";
                script.nonce = [...document.scripts].find(node => node.nonce)?.nonce || "";
                const finish = (error, value) => {
                    clearTimeout(timer); document.removeEventListener(eventName, receive); script.remove();
                    error ? reject(error) : resolve(value);
                };
                const receive = event => {
                    try {
                        const value = JSON.parse(event.detail);
                        if (value.error || typeof value.transaction !== "string" || !value.transaction || atob(value.transaction).startsWith("e:"))
                            throw new Error("无法取得 X 的请求校验信息，请刷新页面后重试");
                        finish(null, value.transaction);
                    } catch (error) { finish(error); }
                };
                document.addEventListener(eventName, receive);
                const timer = setTimeout(() => finish(new Error("X 请求校验信息获取超时，请刷新页面后重试")), 5000);
                script.textContent = `try {
                    const client = await import("https://abs.twimg.com/x-web/x-web/assets/Dl5LCJnr.js");
                    const transaction = await client.nf(new URL(${JSON.stringify(url)}), "POST", () => true);
                    document.dispatchEvent(new CustomEvent(${JSON.stringify(eventName)}, {detail: JSON.stringify({transaction})}));
                } catch { document.dispatchEvent(new CustomEvent(${JSON.stringify(eventName)}, {detail: JSON.stringify({error: true})})); }`;
                document.head.append(script);
            });
        }

        static async interact(tweetId, action) {
            if (!["like", "repost"].includes(action)) throw new Error("未知互动方式");
            if (!API.csrfToken) throw new Error("自动互动需要登录 X");
            const stateURL = API.createTweetJsonEndpointUrlByRestId(tweetId);
            const json = await API.apiRequest(stateURL, {fresh: true});
            if (!json?.data?.tweetResult?.result || json.errors?.length) throw new Error(json.errors?.[0]?.message || "无法确认推文互动状态");
            const {tweetResult, tweetLegacy} = API.parseTweetJsonFrom_TweetResultByRestId(json, tweetId);
            const field = action === "like" ? "favorited" : "retweeted";
            if (tweetResult.rest_id !== tweetId || typeof tweetLegacy?.[field] !== "boolean") throw new Error("无法确认推文互动状态");
            if (tweetLegacy[field]) return "已操作，跳过";
            const [queryId, operation] = action === "like" ? ["gWHQmsY1Atd_XuOoMR2v5A", "FavoriteTweet"] : ["lBRHQaQKWQwF0eaGzH209w", "CreateRetweet"];
            const url = new URL(`/i/api/graphql/${queryId}/${operation}`, location.origin).href;
            const transaction = await API.interactionTransaction(url);
            const response = await fetch(url, {method: "POST", credentials: "include", headers: {
                authorization: API.guestAuthorization, "x-csrf-token": API.csrfToken,
                "x-twitter-auth-type": "OAuth2Session", "x-twitter-active-user": "yes",
                "x-twitter-client-language": "en", "x-client-transaction-id": transaction, "content-type": "application/json"
            }, body: JSON.stringify({queryId, variables: {tweetId, engagementRequest: null}})});
            if (!response.ok) throw new Error(`互动接口 HTTP ${response.status}`);
            const result = await response.json();
            if (result.errors?.length) throw new Error(result.errors[0].message || "X 拒绝了互动请求");
            const confirmed = action === "like" ? result.data?.favorite_tweet === "Done" : result.data?.create_retweet?.retweet_results?.result?.rest_id;
            if (!confirmed) throw new Error("X 未返回互动成功结果");
            API.requestCache.delete(stateURL);
            return "已提交；最终状态以 X 页面为准";
        }

        /** return {tweetResult, tweetLegacy, tweetUser} */
        static parseTweetJsonFrom_TweetDetail(json, tweetId) {
            const instruction = json.data.threaded_conversation_with_injections_v2.instructions.find(ins => ins.type === "TimelineAddEntries");
            const tweetEntry  = instruction.entries.find(ins => ins.entryId === "tweet-" + tweetId);
            let tweetResult = tweetEntry.content.itemContent.tweet_results.result; // {"__typename": "Tweet"} // or {"__typename": "TweetWithVisibilityResults", tweet: {...}} (1641596499351212033)
            if ("tweet" in tweetResult) {
                tweetResult = tweetResult.tweet;
            }
            verbose && console.log("[ujs][parseTweetJsonFrom_TweetDetail] tweetResult", tweetResult, JSON.stringify(tweetResult));
            const tweetUser   = tweetResult.core.user_results.result; // {"__typename": "User"}
            const tweetLegacy = tweetResult.legacy;
            verbose && console.log("[ujs][parseTweetJsonFrom_TweetDetail] tweetLegacy", tweetLegacy, JSON.stringify(tweetLegacy));
            verbose && console.log("[ujs][parseTweetJsonFrom_TweetDetail] tweetUser", tweetUser, JSON.stringify(tweetUser));
            return {tweetResult, tweetLegacy, tweetUser};
        }

        /** return {tweetResult, tweetLegacy, tweetUser} */
        static parseTweetJsonFrom_TweetResultByRestId(json, tweetId) {
            let tweetResult = json.data.tweetResult.result; // {"__typename": "Tweet"} // or {"__typename": "TweetWithVisibilityResults", tweet: {...}} (1641596499351212033)
            if ("tweet" in tweetResult) {
                tweetResult = tweetResult.tweet;
            }
            const tweetUser   = tweetResult.core.user_results.result; // {"__typename": "User"}
            const tweetLegacy = tweetResult.legacy;
            return {tweetResult, tweetLegacy, tweetUser};
        }

        /**
         * @typedef {Object} TweetMediaEntry
         * @property {string} screen_name - "kreamu"
         * @property {string} tweet_id - "1687962620173733890"
         * @property {string} download_url - "https://pbs.twimg.com/media/FWYvXNMXgAA7se2?format=jpg&name=orig"
         * @property {"photo" | "video"} type - "photo"
         * @property {"photo" | "video" | "animated_gif"} type_original - "photo"
         * @property {number} index - 0
         * @property {number} type_index - 0
         * @property {number} type_index_original - 0
         * @property {string} preview_url - "https://pbs.twimg.com/media/FWYvXNMXgAA7se2.jpg"
         * @property {string} media_id  -   "1687949851516862464"
         * @property {string} media_key - "7_1687949851516862464"
         * @property {string} expanded_url - "https://twitter.com/kreamu/status/1687962620173733890/video/1"
         * @property {string} short_expanded_url - "pic.twitter.com/KeXR8T910R"
         * @property {string} short_tweet_url - "https://t.co/KeXR8T910R"
         * @property {string} tweet_text - "Tracer providing some In-flight entertainment"
         */
        /** @returns {TweetMediaEntry[]} */
        static parseTweetLegacyMedias(tweetResult, tweetLegacy, tweetUser) {
            let sourceMedias = [];

            if (tweetLegacy.extended_entities && tweetLegacy.extended_entities.media) {
                sourceMedias = tweetLegacy.extended_entities.media;
            } else if ("card" in tweetResult) {
                try {
                    const unified_card = tweetResult.card.legacy.binding_values.find(bv => bv.key === "unified_card");
                    verbose && console.log("[ujs][getTweetMedias] unified_card", unified_card, unified_card.value.string_value);
                    const value = JSON.parse(unified_card.value.string_value);
                    verbose && console.log("[ujs][getTweetMedias] unified_card value", value);
                    sourceMedias = Object.values(value.media_entities);
                } catch (e) {
                    verbose && console.log("[ujs][getTweetMedias] failed to parse unified_card", e);
                    return [];
                }
            } else {
                return [];
            }

            const medias = [];
            const typeIndex = {}; // "photo", "video", "animated_gif"
            let index = -1;

            for (const media of sourceMedias) {
                index++;
                let   type          = media.type;
                const type_original = media.type;
                typeIndex[type] = (typeIndex[type] === undefined ? -1 : typeIndex[type]) + 1;
                if (type === "animated_gif") {
                    type = "video";
                    typeIndex[type] = (typeIndex[type] === undefined ? -1 : typeIndex[type]) + 1;
                }

                let download_url;
                if (media.video_info) {
                    const videoInfo = media.video_info.variants
                        .filter(el => el.content_type === "video/mp4")
                        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
                    download_url = videoInfo?.url;
                } else {
                    if (media.media_url_https.includes("?format=")) {
                        download_url = media.media_url_https;
                    } else {
                        // "https://pbs.twimg.com/media/FWYvXNMXgAA7se2.jpg" -> "https://pbs.twimg.com/media/FWYvXNMXgAA7se2?format=jpg&name=orig"
                        const parts = media.media_url_https.split(".");
                        const ext = parts[parts.length - 1];
                        const urlPart = parts.slice(0, -1).join(".");
                        download_url = `${urlPart}?format=${ext}&name=orig`;
                    }
                }

                const screen_name   = tweetUser.legacy.screen_name;              // "kreamu"
                const tweet_id      = tweetResult.rest_id || tweetLegacy.id_str; // "1687962620173733890"

                const type_index          = typeIndex[type];          // 0
                const type_index_original = typeIndex[type_original]; // 0

                const preview_url = media.media_url_https; // "https://pbs.twimg.com/ext_tw_video_thumb/1687949851516862464/pu/img/mTBjwz--nylYk5Um.jpg"
                const media_id    = media.id_str;          //   "1687949851516862464"
                const media_key   = media.media_key;       // "7_1687949851516862464"

                const expanded_url       = media.expanded_url; // "https://twitter.com/kreamu/status/1687962620173733890/video/1"
                const short_expanded_url = media.display_url;  // "pic.twitter.com/KeXR8T910R"
                const short_tweet_url    = media.url;          // "https://t.co/KeXR8T910R"
                const tweet_text = (tweetResult.note_tweet?.note_tweet_results?.result?.text || tweetLegacy.full_text || "")
                                              .replace(` ${media.url}`, "");

                // {screen_name, tweet_id, download_url, preview_url, type_index}
                /** @type {TweetMediaEntry} */
                const mediaEntry = {
                    screen_name, tweet_id,
                    display_name: tweetUser.legacy.name || screen_name,
                    created_at: tweetLegacy.created_at,
                    download_url, type, type_original, index,
                    type_index, type_index_original,
                    preview_url, media_id, media_key,
                    expanded_url, short_expanded_url, short_tweet_url, tweet_text,
                };
                medias.push(mediaEntry);
            }

            verbose && console.log("[ujs][parseTweetLegacyMedias] medias", medias);
            return medias;
        }

        /**
         * Returns an array like this (https://x.com/kirachem/status/1805456475893928166):
         * [
             {
              "screen_name": "kirachem",
              "tweet_id": "1805456475893928166",
              "download_url": "https://video.twimg.com/amplify_video/1805450004041285634/vid/avc1/1080x1080/2da-wiS9XJ42-9rv.mp4?tag=16",
              "type": "video",
              "type_original": "video",
              "index": 0,
              "type_index": 0,
              "type_index_original": 0,
              "preview_url": "https://pbs.twimg.com/media/GQ4_SPoakAAnW8e.jpg",
              "media_id": "1805450004041285634",
              "media_key": "13_1805450004041285634",
              "expanded_url": "https://twitter.com/kirachem/status/1805456475893928166/video/1",
              "short_expanded_url": "pic.twitter.com/VnOcUSsGaC",
              "short_tweet_url": "https://t.co/VnOcUSsGaC",
              "tweet_text": "Bunny Tifa (Cloud's POV)"
             }
            ]
         */
        static async getTweetMedias(tweetId) {
            /* "old" (no more works / requires "x-client-transaction-id" header) and "new" API selection */

         // const url = API.createTweetJsonEndpointUrl(tweetId); // old 2025.04
            const url = API.createTweetJsonEndpointUrlByRestId(tweetId);

            const json = await API.apiRequest(url);
            verbose && console.log("[ujs][getTweetMedias]", json, JSON.stringify(json));

         // const {tweetResult, tweetLegacy, tweetUser} = API.parseTweetJsonFrom_TweetDetail(json, tweetId); // [old] used before 2025.04
            if (!json?.data?.tweetResult?.result) throw new Error(json?.errors?.[0]?.message || "媒体接口未返回推文数据，请确认推文可访问。");
            const {tweetResult, tweetLegacy, tweetUser} = API.parseTweetJsonFrom_TweetResultByRestId(json, tweetId);

            let result = API.parseTweetLegacyMedias(tweetResult, tweetLegacy, tweetUser);

            if (tweetResult.quoted_status_result && tweetResult.quoted_status_result.result /* check is the qouted tweet not deleted */) {
                let tweetResultQuoted = tweetResult.quoted_status_result.result;
                if ("tweet" in tweetResultQuoted) { // tweetResultQuoted.__typename === "TweetWithVisibilityResults"
                    tweetResultQuoted = tweetResultQuoted.tweet;
                }
                const tweetLegacyQuoted = tweetResultQuoted.legacy;
                const tweetUserQuoted   = tweetResultQuoted.core.user_results.result;
                result = [...result, ...API.parseTweetLegacyMedias(tweetResultQuoted, tweetLegacyQuoted, tweetUserQuoted)];
            }

            return result;
        }

        /*  // dev only snippet (to extract params):
            a = new URL(`https://x.com/i/api/graphql/VwKJcAd7zqlBOitPLUrB8A/TweetDetail?...`);
            console.log("variables",    JSON.stringify(JSON.parse(Object.fromEntries(a.searchParams).variables),    null, "    "))
            console.log("features",     JSON.stringify(JSON.parse(Object.fromEntries(a.searchParams).features),     null, "    "))
            console.log("fieldToggles", JSON.stringify(JSON.parse(Object.fromEntries(a.searchParams).fieldToggles), null, "    "))
        */

        // todo: keep `queryId` updated
        // https://github.com/fa0311/TwitterInternalAPIDocument/blob/master/docs/json/API.json
        static TweetDetailQueryId         = "_8aYOgEDz35BrBcBal1-_w"; // TweetDetail      (for videos and media tab)
        static UserByScreenNameQueryId    = "1VOOyvKkiI3FMmkeDNxM9A"; // UserByScreenName (for the direct user profile url)
        static TweetResultByRestIdQueryId = "zAz9764BcLZOJ0JU2wrd1A"; // TweetResultByRestId (an alternative for TweetDetail)


        // get a URL for TweetResultByRestId endpoint
        static createTweetJsonEndpointUrlByRestId(tweetId) {
            const variables = {
                "tweetId": tweetId,
                "withCommunity": false,
                "includePromotedContent": false,
                "withVoice": false
            };
            const features = {
                "creator_subscriptions_tweet_preview_api_enabled": true,
                "premium_content_api_read_enabled": false,
                "communities_web_enable_tweet_community_results_fetch": true,
                "c9s_tweet_anatomy_moderator_badge_enabled": true,
                "responsive_web_grok_analyze_button_fetch_trends_enabled": false,
                "responsive_web_grok_analyze_post_followups_enabled": false,
                "responsive_web_jetfuel_frame": false,
                "responsive_web_grok_share_attachment_enabled": true,
                "articles_preview_enabled": true,
                "responsive_web_edit_tweet_api_enabled": true,
                "graphql_is_translatable_rweb_tweet_is_translatable_enabled": true,
                "view_counts_everywhere_api_enabled": true,
                "longform_notetweets_consumption_enabled": true,
                "responsive_web_twitter_article_tweet_consumption_enabled": true,
                "tweet_awards_web_tipping_enabled": false,
                "responsive_web_grok_show_grok_translated_post": false,
                "responsive_web_grok_analysis_button_from_backend": false,
                "creator_subscriptions_quote_tweet_preview_enabled": false,
                "freedom_of_speech_not_reach_fetch_enabled": true,
                "standardized_nudges_misinfo": true,
                "tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled": true,
                "longform_notetweets_rich_text_read_enabled": true,
                "longform_notetweets_inline_media_enabled": true,
                "profile_label_improvements_pcf_label_in_post_enabled": true,
                "rweb_tipjar_consumption_enabled": true,
                "verified_phone_label_enabled": false,
                "responsive_web_grok_image_annotation_enabled": true,
                "responsive_web_graphql_skip_user_profile_image_extensions_enabled": false,
                "responsive_web_graphql_timeline_navigation_enabled": true,
                "responsive_web_enhance_cards_enabled": false
            };
            const fieldToggles = {
                "withArticleRichContentState": true,
                "withArticlePlainText": false,
                "withGrokAnalyze": false,
                "withDisallowedReplyControls": false
            };

            const urlBase = `https://${sitename}.com/i/api/graphql/${API.TweetResultByRestIdQueryId}/TweetResultByRestId`;
            const urlObj = new URL(urlBase);
            urlObj.searchParams.set("variables", JSON.stringify(variables));
            urlObj.searchParams.set("features", JSON.stringify(features));
            urlObj.searchParams.set("fieldToggles", JSON.stringify(fieldToggles));
            const url = urlObj.toString();
            return url;
        }

        // get a URL for TweetDetail endpoint
        static createTweetJsonEndpointUrl(tweetId) {
            const variables = {
                "focalTweetId": tweetId,
                "rankingMode": "Relevance",
                "includePromotedContent": true,
                "withCommunity": true,
                "withQuickPromoteEligibilityTweetFields": true,
                "withBirdwatchNotes": true,
                "withVoice": true
            };
            const features = {
                "rweb_video_screen_enabled": false,
                "profile_label_improvements_pcf_label_in_post_enabled": true,
                "rweb_tipjar_consumption_enabled": true,
                "verified_phone_label_enabled": false,
                "creator_subscriptions_tweet_preview_api_enabled": true,
                "responsive_web_graphql_timeline_navigation_enabled": true,
                "responsive_web_graphql_skip_user_profile_image_extensions_enabled": false,
                "premium_content_api_read_enabled": false,
                "communities_web_enable_tweet_community_results_fetch": true,
                "c9s_tweet_anatomy_moderator_badge_enabled": true,
                "responsive_web_grok_analyze_button_fetch_trends_enabled": false,
                "responsive_web_grok_analyze_post_followups_enabled": true,
                "responsive_web_jetfuel_frame": false,
                "responsive_web_grok_share_attachment_enabled": true,
                "articles_preview_enabled": true,
                "responsive_web_edit_tweet_api_enabled": true,
                "graphql_is_translatable_rweb_tweet_is_translatable_enabled": true,
                "view_counts_everywhere_api_enabled": true,
                "longform_notetweets_consumption_enabled": true,
                "responsive_web_twitter_article_tweet_consumption_enabled": true,
                "tweet_awards_web_tipping_enabled": false,
                "responsive_web_grok_show_grok_translated_post": false,
                "responsive_web_grok_analysis_button_from_backend": true,
                "creator_subscriptions_quote_tweet_preview_enabled": false,
                "freedom_of_speech_not_reach_fetch_enabled": true,
                "standardized_nudges_misinfo": true,
                "tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled": true,
                "longform_notetweets_rich_text_read_enabled": true,
                "longform_notetweets_inline_media_enabled": true,
                "responsive_web_grok_image_annotation_enabled": true,
                "responsive_web_enhance_cards_enabled": false
            };
            const fieldToggles = {
                "withArticleRichContentState":true,
                "withArticlePlainText":false,
                "withGrokAnalyze":false,
                "withDisallowedReplyControls":false
            };

            const urlBase = `https://${sitename}.com/i/api/graphql/${API.TweetDetailQueryId}/TweetDetail`;
            const urlObj = new URL(urlBase);
            urlObj.searchParams.set("variables", JSON.stringify(variables));
            urlObj.searchParams.set("features", JSON.stringify(features));
            urlObj.searchParams.set("fieldToggles", JSON.stringify(fieldToggles));
            const url = urlObj.toString();
            return url;
        }

        // get data from UserByScreenName endpoint
        static async getUserInfo(username) {
            const variables = {
                "screen_name": username
            };
            const features = {
                "hidden_profile_subscriptions_enabled": true,
                "profile_label_improvements_pcf_label_in_post_enabled": true,
                "rweb_tipjar_consumption_enabled": true,
                "verified_phone_label_enabled": false,
                "subscriptions_verification_info_is_identity_verified_enabled": true,
                "subscriptions_verification_info_verified_since_enabled": true,
                "highlights_tweets_tab_ui_enabled": true,
                "responsive_web_twitter_article_notes_tab_enabled": true,
                "subscriptions_feature_can_gift_premium": true,
                "creator_subscriptions_tweet_preview_api_enabled": true,
                "responsive_web_graphql_skip_user_profile_image_extensions_enabled": false,
                "responsive_web_graphql_timeline_navigation_enabled": true
            };
            const fieldToggles = {
                "withAuxiliaryUserLabels": true
            };

            const urlBase = `https://${sitename}.com/i/api/graphql/${API.UserByScreenNameQueryId}/UserByScreenName?`;
            const urlObj = new URL(urlBase);
            urlObj.searchParams.set("variables", JSON.stringify(variables));
            urlObj.searchParams.set("features", JSON.stringify(features));
            urlObj.searchParams.set("fieldToggles", JSON.stringify(fieldToggles));
            const url = urlObj.toString();

            const json = await API.apiRequest(url);
            verbose && console.log("[ujs][getUserInfo][json]", json);
            return json.data.user.result.legacy.entities.url?.urls[0].expanded_url;
        }
    }

    return API;
}

function getHistoryHelper() {
    function migrateLocalStore() {
        // 2023.07.05 // todo: uncomment after two+ months
        // Currently I disable it for cases if some browser's tabs uses the old version of the script.
        // const migrated = localStorage.getItem(StorageNames.migrated);
        // if (migrated === "true") {
        //     return;
        // }

        const newToOldNameMap = [
            [StorageNames.settings,                StorageNamesOld.settings],
            [StorageNames.settingsImageHistoryBy,  StorageNamesOld.settingsImageHistoryBy],
            [StorageNames.downloadedImageNames,    StorageNamesOld.downloadedImageNames],
            [StorageNames.downloadedImageTweetIds, StorageNamesOld.downloadedImageTweetIds],
            [StorageNames.downloadedVideoTweetIds, StorageNamesOld.downloadedVideoTweetIds],
        ];

        /**
         * @param {string} newName
         * @param {string} oldName
         * @param {string} value
         */
        function setValue(newName, oldName, value) {
            try {
                localStorage.setItem(newName, value);
            } catch (err) {
                localStorage.removeItem(oldName); // if there is no space ("exceeded the quota")
                localStorage.setItem(newName, value);
            }
            localStorage.removeItem(oldName);
        }

        function mergeOldWithNew({newName, oldName}) {
            const oldValueStr = localStorage.getItem(oldName);
            if (oldValueStr === null) {
                return;
            }
            const newValueStr = localStorage.getItem(newName);
            if (newValueStr === null) {
                setValue(newName, oldName, oldValueStr);
                return;
            }
            try {
                const oldValue = JSON.parse(oldValueStr);
                const newValue = JSON.parse(newValueStr);
                if (Array.isArray(oldValue) && Array.isArray(newValue)) {
                    const resultArray = [...new Set([...newValue, ...oldValue])];
                    const resultArrayStr = JSON.stringify(resultArray);
                    setValue(newName, oldName, resultArrayStr);
                }
            } catch (err) {
                // return;
            }
        }

        for (const [newName, oldName] of newToOldNameMap) {
            mergeOldWithNew({newName, oldName});
        }
        // localStorage.setItem(StorageNames.migrated, "true");
    }

    function exportHistory(onDone) {
        const exportObject = [
            StorageNames.settings,
            StorageNames.settingsImageHistoryBy,
            StorageNames.downloadedImageNames,    // only if "settingsImageHistoryBy" === "IMAGE_NAME" (by default)
            StorageNames.downloadedImageTweetIds, // only if "settingsImageHistoryBy" === "TWEET_ID" (need to set manually with DevTools)
            StorageNames.downloadedVideoTweetIds,
        ].reduce((acc, name) => {
            const valueStr = localStorage.getItem(name);
            if (valueStr === null) {
                return acc;
            }
            let value = JSON.parse(valueStr);
            if (Array.isArray(value)) {
                value = [...new Set(value)];
            }
            acc[name] = value;
            return acc;
        }, {});
        const browserName = localStorage.getItem(StorageNames.browserName) || getBrowserName();
        const browserLine = browserName ? "-" + browserName : "";

        downloadBlob(new Blob([toLineJSON(exportObject, true)]), `ujs-twitter-click-n-save-export-${formatDate(new Date(), datePattern)}${browserLine}.json`);
        onDone();
    }

    function verify(jsonObject) {
        if (Array.isArray(jsonObject)) {
            throw new Error("Wrong object! JSON contains an array.");
        }
        if (Object.keys(jsonObject).some(key => !key.startsWith("ujs-twitter-click-n-save"))) {
            throw new Error("Wrong object! The keys should start with 'ujs-twitter-click-n-save'.");
        }
    }

    function importHistory(onDone, onError) {
        const importInput = document.createElement("input");
        importInput.type = "file";
        importInput.accept = "application/json";
        importInput.style.display = "none";
        document.body.prepend(importInput);
        importInput.addEventListener("change", async _event => {
            let json;
            try {
                json = JSON.parse(await importInput.files[0].text());
                verify(json);

                Object.entries(json).forEach(([key, value]) => {
                    if (Array.isArray(value)) {
                        value = [...new Set(value)];
                    }
                    localStorage.setItem(key, JSON.stringify(value));
                });
                onDone();
            } catch (err) {
                onError(err);
            } finally {
                await sleep(1000);
                importInput.remove();
            }
        });
        importInput.click();
    }

    function mergeHistory(onDone, onError) { // Only merges arrays
        const mergeInput = document.createElement("input");
        mergeInput.type = "file";
        mergeInput.accept = "application/json";
        mergeInput.style.display = "none";
        document.body.prepend(mergeInput);
        mergeInput.addEventListener("change", async _event => {
            let json;
            try {
                json = JSON.parse(await mergeInput.files[0].text());
                verify(json);
                Object.entries(json).forEach(([key, value]) => {
                    if (!Array.isArray(value)) {
                        return;
                    }
                    const existedValue = JSON.parse(localStorage.getItem(key));
                    if (Array.isArray(existedValue)) {
                        const resultValue = [...new Set([...existedValue, ...value])];
                        localStorage.setItem(key, JSON.stringify(resultValue));
                    } else {
                        localStorage.setItem(key, JSON.stringify(value));
                    }
                });
                onDone();
            } catch (err) {
                onError(err);
            } finally {
                await sleep(1000);
                mergeInput.remove();
            }
        });
        mergeInput.click();
    }

    return {exportHistory, importHistory, mergeHistory, migrateLocalStore};
}

// ---------------------------------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------------------------------
// --- Common Utils --- //

// --- LocalStorage util class --- //
function hoistLS(settings = {}) {
    const {
        verbose, // debug "messages" in the document.title
    } = settings;

    class LS {
        constructor(name) {
            this.name = name;
        }
        getItem(defaultValue) {
            return LS.getItem(this.name, defaultValue);
        }
        setItem(value) {
            LS.setItem(this.name, value);
        }
        removeItem() {
            LS.removeItem(this.name);
        }
        async pushItem(value) {  // array method
            await LS.pushItem(this.name, value);
        }
        async popItem(value) {   // array method
            await LS.popItem(this.name, value);
        }
        hasItem(value) {         // array method
            return LS.hasItem(this.name, value);
        }

        static getItem(name, defaultValue) {
            const value = localStorage.getItem(name);
            if (value === undefined) {
                return undefined;
            }
            if (value === null) { // when there is no such item
                LS.setItem(name, defaultValue);
                return defaultValue;
            }
            return JSON.parse(value);
        }
        static setItem(name, value) {
            localStorage.setItem(name, JSON.stringify(value));
        }
        static removeItem(name) {
            localStorage.removeItem(name);
        }
        static async pushItem(name, value) {
            const array = LS.getItem(name, []);
            array.push(value);
            LS.setItem(name, array);

            //sanity check
            await sleep(50);
            if (!LS.hasItem(name, value)) {
                if (verbose) {
                    document.title = "🟥" + document.title;
                }
                await LS.pushItem(name, value);
            }
        }
        static async popItem(name, value) { // remove from an array
            const array = LS.getItem(name, []);
            if (array.indexOf(value) !== -1) {
                array.splice(array.indexOf(value), 1);
                LS.setItem(name, array);

                //sanity check
                await sleep(50);
                if (LS.hasItem(name, value)) {
                    if (verbose) {
                        document.title = "🟨" + document.title;
                    }
                    await LS.popItem(name, value);
                }
            }
        }
        static hasItem(name, value) { // has in array
            const array = LS.getItem(name, []);
            return array.indexOf(value) !== -1;
        }
    }

    return LS;
}

// --- Just groups them in a function for the convenient code looking --- //
function getUtils({verbose}) {
    function sleep(time) {
        return new Promise(resolve => setTimeout(resolve, time));
    }

    async function fetchResource(url, onProgress = props => console.log(props), headersOnly = false) {
        try {
            /** @type {Response} */
            let response = await fetch(url, {
                method: headersOnly ? "HEAD" : "GET",
            });
            if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}: ${url}`), {status: response.status});
            const lastModifiedDateSeconds = response.headers.get("last-modified");
            const contentType = response.headers.get("content-type");

            const lastModifiedDate = lastModifiedDateSeconds || "";
            const extension = contentType ? extensionFromMime(contentType.split(";")[0]) : (new URL(url).searchParams.get("format") || new URL(url).pathname.match(/\.(jpg|png|webp|gif|mp4)$/i)?.[1]);

            if (onProgress && !headersOnly) {
                response = await responseProgressProxy(response, onProgress);
            }

            const blob = headersOnly ? null : await response.blob();

            // https://pbs.twimg.com/media/AbcdEFgijKL01_9?format=jpg&name=orig                                     -> AbcdEFgijKL01_9
            // https://pbs.twimg.com/ext_tw_video_thumb/1234567890123456789/pu/img/Ab1cd2345EFgijKL.jpg?name=orig   -> Ab1cd2345EFgijKL.jpg
            // https://video.twimg.com/ext_tw_video/1234567890123456789/pu/vid/946x720/Ab1cd2345EFgijKL.mp4?tag=10  -> Ab1cd2345EFgijKL.mp4
            const _url = new URL(url);
            const {filename} = (_url.origin + _url.pathname).match(/(?<filename>[^\/]+$)/).groups;

            const {name} = filename.match(/(?<name>^[^.]+)/).groups;
            return {blob, lastModifiedDate, contentType, extension, name, status: response.status};
        } catch (error) {
            verbose && console.error("[ujs][fetchResource]", url);
            verbose && console.error("[ujs][fetchResource]", error);
            throw error;
        }
    }

    function extensionFromMime(mimeType) {
        let extension = mimeType.match(/(?<=\/).+/)[0];
        extension = extension === "jpeg" ? "jpg" : extension;
        return extension;
    }

    // the original download url will be posted as hash of the blob url, so you can check it in the download manager's history
    function downloadBlob(blob, name, url) {
        const anchor = document.createElement("a");
        anchor.setAttribute("download", name || "");
        const blobUrl = URL.createObjectURL(blob);
        anchor.href = blobUrl + (url ? ("#" + url) : "");
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
    }

    /**
     * Formats date. Supports: YY.YYYY.MM.DD hh:mm:ss.
     * Default format: "YYYY.MM.DD".
     * formatDate() -> "2022.01.07"
     * @param {Date | string | number} [dateValue]
     * @param {string}  [pattern = "YYYY.MM.DD"]
     * @param {boolean} [utc = true]
     * @return {string}
     */
    function formatDate(dateValue = new Date(), pattern = "YYYY.MM.DD", utc = true) {
        dateValue = firefoxDateFix(dateValue);
        const date = new Date(dateValue);
        if (date.toString() === "Invalid Date") {
            console.warn("Invalid Date value: ", dateValue);
        }
        const formatter = new DateFormatter(date, utc);
        return pattern.replaceAll(/YYYY|YY|MM|DD|hh|mm|ss/g, (...args) => {
            const property = args[0];
            return formatter[property];
        });
    }
    function firefoxDateFix(dateValue) {
        if (isString(dateValue)) {
            return dateValue.replace(/(?<y>\d{4})\.(?<m>\d{2})\.(?<d>\d{2})/, "$<y>-$<m>-$<d>");
        }
        return dateValue;
    }
    function isString(value) {
        return typeof value === "string";
    }
    function pad0(value, count = 2) {
        return value.toString().padStart(count, "0");
    }
    class DateFormatter {
        constructor(date = new Date(), utc = true) {
            this.date = date;
            this.utc = utc ? "UTC" : "";
        }
        get ss() { return pad0(this.date[`get${this.utc}Seconds`]()); }
        get mm() { return pad0(this.date[`get${this.utc}Minutes`]()); }
        get hh() { return pad0(this.date[`get${this.utc}Hours`]()); }
        get DD() { return pad0(this.date[`get${this.utc}Date`]()); }
        get MM() { return pad0(this.date[`get${this.utc}Month`]() + 1); }
        get YYYY() { return pad0(this.date[`get${this.utc}FullYear`](), 4); }
        get YY() { return this.YYYY.slice(2); }
    }

    function addCSS(css) {
        const styleElem = document.createElement("style");
        styleElem.textContent = css;
        document.body.append(styleElem);
        return styleElem;
    }

    function getCookie(name) {
        verbose && console.log("[ujs][getCookie]", document.cookie);
        const regExp = new RegExp(`(?<=${name}=)[^;]+`);
        return document.cookie.match(regExp)?.[0];
    }

    function throttle(runnable, time = 50) {
        let waiting = false;
        let queued = false;
        let context;
        let args;

        return function() {
            if (!waiting) {
                waiting = true;
                setTimeout(function() {
                    if (queued) {
                        runnable.apply(context, args);
                        context = args = undefined;
                    }
                    waiting = queued = false;
                }, time);
                return runnable.apply(this, arguments);
            } else {
                queued = true;
                context = this;
                args = arguments;
            }
        }
    }

    function throttleWithResult(func, time = 50) {
        let waiting = false;
        let args;
        let context;
        let timeout;
        let promise;

        return async function() {
            if (!waiting) {
                waiting = true;
                timeout = new Promise(async resolve => {
                    await sleep(time);
                    waiting = false;
                    resolve();
                });
                return func.apply(this, arguments);
            } else {
                args = arguments;
                context = this;
            }

            if (!promise) {
                promise = new Promise(async resolve => {
                    await timeout;
                    const result = func.apply(context, args);
                    args = context = promise = undefined;
                    resolve(result);
                });
            }
            return promise;
        }
    }

    function xpath(path, node = document) {
        let xPathResult = document.evaluate(path, node, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
        return xPathResult.singleNodeValue;
    }
    function xpathAll(path, node = document) {
        let xPathResult = document.evaluate(path, node, null, XPathResult.ORDERED_NODE_ITERATOR_TYPE, null);
        const nodes = [];
        try {
            let node = xPathResult.iterateNext();

            while (node) {
                nodes.push(node);
                node = xPathResult.iterateNext();
            }
            return nodes;
        } catch (err) {
            // todo need investigate it
            console.error(err); // "The document has mutated since the result was returned."
            return [];
        }
    }

    const identityContentEncodings = new Set([null, "identity", "no encoding"]);
    /** @param {Response} response */
    function getOnProgressProps(response) {
        const {headers, status, statusText, url, redirected, ok} = response;
        const isIdentity = identityContentEncodings.has(headers.get("Content-Encoding"));
        const compressed = !isIdentity;
        const _contentLength = parseInt(headers.get("Content-Length")); // `get()` returns `null` if no header present
        const contentLength = isNaN(_contentLength) ? null : _contentLength;
        const lengthComputable = isIdentity && _contentLength !== null;

        // Original XHR behaviour; in TM it equals to `contentLength`, or `-1` if `contentLength` is `null` (and `0`?).
        const total = lengthComputable ? contentLength : 0;
        const gmTotal = contentLength > 0 ? contentLength : -1; // Like `total` is in TM and GM.

        return {
            gmTotal, total, lengthComputable,
            compressed, contentLength,
            headers, status, statusText, url, redirected, ok
        };
    }


    async function responseProgressProxy(response, onProgress) {
        const onProgressProps = getOnProgressProps(response);
        let loaded = 0;
        const reader = response.body.getReader();

        if (isFirefox) {
            const chunks = [];
            while (true) {
                const {done, /** @type {Uint8Array} */ value} = await reader.read();
                if (done) {
                    break;
                }
                loaded += value.length;
                chunks.push(value);
                try {
                    onProgress({ loaded, ...onProgressProps });
                } catch (err) {
                    console.error("[ujs][onProgress]:", err);
                }
            }
            reader.releaseLock();
            return new ResponseEx(new Blob(chunks), response);
        }

        const readableStream = new ReadableStream({
            async start(controller) {
                while (true) {
                    const {done, /** @type {Uint8Array} */ value} = await reader.read();
                    if (done) {
                        break;
                    }
                    loaded += value.length;
                    try {
                        onProgress({loaded, ...onProgressProps});
                    } catch (err) {
                        console.error("[ujs][onProgress]:", err);
                    }
                    controller.enqueue(value);
                }
                controller.close();
                reader.releaseLock();
            },
            cancel() {
                void reader.cancel();
            }
        });
        return new ResponseEx(readableStream, response);
    }
    class ResponseEx extends Response {
        [Symbol.toStringTag] = "ResponseEx";

        constructor(body, {headers, status, statusText, url, redirected, type, ok}) {
            super(body, {
                status, statusText, headers: {
                    ...headers,
                    "content-type": headers.get("content-type")?.split("; ")[0] // Fixes Blob type ("text/html; charset=UTF-8") in TM
                }
            });
            this._type = type;
            this._url = url;
            this._redirected = redirected;
            this._ok = ok;
            this._headers = headers; // `HeadersLike` is more user-friendly for debug than the original `Headers` object
        }
        get redirected() { return this._redirected; }
        get url() { return this._url; }
        get type() { return this._type || "basic"; }
        get ok() { return this._ok; }
        /** @returns {Headers} - `Headers`-like object */
        get headers() { return this._headers; }
    }

    function toLineJSON(object, prettyHead = false) {
        let result = "{\n";
        const entries = Object.entries(object);
        const length = entries.length;
        if (prettyHead && length > 0) {
            result += `"${entries[0][0]}":${JSON.stringify(entries[0][1], null, " ")}`;
            if (length > 1) {
                result += `,\n\n`;
            }
        }
        for (let i = 1; i < length - 1; i++) {
            result += `"${entries[i][0]}":${JSON.stringify(entries[i][1])},\n`;
        }
        if (length > 0 && !prettyHead || length > 1) {
            result += `"${entries[length - 1][0]}":${JSON.stringify(entries[length - 1][1])}`;
        }
        result += `\n}`;
        return result;
    }

    // Sometimes it's `false` for unknown reason in FF.
    const isFirefoxUserscriptContext = typeof wrappedJSObject === "object" && wrappedJSObject !== null;
    const isFirefox = navigator.userAgent.toLowerCase().indexOf("firefox") !== -1;
    verbose && console.log("[ujs] isFirefoxUserscriptContext", isFirefoxUserscriptContext);

    function getBrowserName() {
        const userAgent = window.navigator.userAgent.toLowerCase();
        return userAgent.indexOf("edge") > -1 ? "edge-legacy"
            : userAgent.indexOf("edg") > -1 ? "edge"
            : userAgent.indexOf("opr") > -1 && !!window.opr ? "opera"
            : userAgent.indexOf("chrome") > -1 && !!window.chrome ? "chrome"
            : userAgent.indexOf("firefox") > -1 ? "firefox"
            : userAgent.indexOf("safari") > -1 ? "safari"
            : "";
    }

    /**
     * Formats bytes mostly like Windows does,
     * but in some rare cases the result is different.
     * @param {number} bytes
     * @return {string}
     */
    function formatSizeWinLike(bytes) {
        if (bytes < 1024) { return bytes + " B"; }
        const sizes = ["B", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
        let i = Math.floor(Math.log(bytes) / Math.log(1024));
        let result = bytes / Math.pow(1024, i);
        if (result >= 1000) {
            i++;
            result /= 1024;
        }
        return toTruncPrecision3(result) + " " + sizes[i];
    }

    /**
     * @example
     * 10.1005859375 -> "10.1"
     * 9.99902343750 -> "9.99"
     * 836.966796875 -> "836"
     * 0.08   -> "0.08"
     * 0.099  -> "0.09"
     * 0.0099 -> "0"
     * @param {number} number
     * @return {string}
     */
    function toTruncPrecision3(number) {
        let result;
        if (number < 10) {
            result = Math.trunc(number * 100) / 100;
        } else if (number < 100) {
            result = Math.trunc(number * 10) / 10;
        } else if (number < 1000) {
            result = Math.trunc(number);
        } else {
            return Math.trunc(number).toString();
        }
        if (number < 0.1) {
            return result.toPrecision(1);
        } else if (number < 1) {
            return result.toPrecision(2);
        }
        return result.toPrecision(3);
    }

    return {
        sleep, fetchResource, extensionFromMime, downloadBlob, formatDate,
        addCSS,
        getCookie,
        throttle, throttleWithResult,
        xpath, xpathAll,
        responseProgressProxy,
        toLineJSON,
        isFirefox,
        isFirefoxUserscriptContext,
        getBrowserName,
        formatSizeWinLike,
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------------------------------

// Local fork: UI and naming settings. Media parsing and downloading above derive from AlttiRi's GPL-3.0 script.
function createNamingRules() {
    const defaults = {template: "{author}_{date}_{tweetId}_{index}", separate: false,
        imageTemplate: "{author}_{date}_{tweetId}_{index}", videoTemplate: "{author}_{date}_{tweetId}_{index}",
        dateFormat: "YYYY-MM-DD", timezone: "local", textLength: 60};
    const tokens = ["author", "displayName", "tweetId", "date", "downloadDate", "mediaDate", "index", "type", "original", "text"];
    function validate(config) {
        for (const key of config.separate ? ["imageTemplate", "videoTemplate"] : ["template"]) {
            const template = config[key] || "";
            const unknown = [...template.matchAll(/\{([^{}]*)\}/g)].map(match => match[1]).filter(key => !tokens.includes(key));
            if (unknown.length) return `未知变量：${[...new Set(unknown)].join("、")}`;
            if (/[{}]/.test(template.replace(/\{[^{}]*\}/g, ""))) return "模板中的花括号不完整。";
        }
        if (!/^(?:YYYY|YY|MM|DD|hh|mm|ss|[-_. ])+$/.test(config.dateFormat)) return "日期格式支持 YYYY、YY、MM、DD、hh、mm、ss，以及 - _ . 和空格。";
        return "";
    }
    function timestamp(media) {
        const explicit = media.created_at == null ? NaN : new Date(media.created_at).getTime();
        if (Number.isFinite(explicit)) return explicit;
        if (/^\d{15,}$/.test(media.tweet_id || "")) return Number((BigInt(media.tweet_id) >> 22n) + 1288834974657n);
        return NaN;
    }
    function date(value, config) {
        if (value === "" || value == null || !Number.isFinite(new Date(value).getTime())) return "";
        return formatDate(value, config.dateFormat, config.timezone === "utc");
    }
    function clean(value) {
        return String(value).normalize("NFC").replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_")
            .replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "");
    }
    function filename(media, resource, config) {
        const template = (config.separate ? config[media.type === "video" ? "videoTemplate" : "imageTemplate"] : config.template).trim() || defaults.template;
        const extension = /^(jpg|jpeg|png|webp|gif|avif|mp4|mov)$/i.test(resource.extension || "") ? resource.extension.toLowerCase().replace(/^jpeg$/, "jpg") : (media.type === "video" ? "mp4" : "jpg");
        const values = {author: media.screen_name || "unknown", displayName: media.display_name || media.screen_name || "unknown",
            tweetId: media.tweet_id || "", date: date(timestamp(media), config), downloadDate: date(new Date(), config),
            mediaDate: date(resource.lastModifiedDate, config), index: String((media.index ?? 0) + 1).padStart(2, "0"),
            type: media.type_original === "animated_gif" ? "gif" : media.type === "video" ? "video" : "image",
            original: resource.name || media.media_id || "media", text: [...(media.tweet_text || "")].slice(0, config.textLength).join("")};
        // Limit variable fields, keeping fixed identity fields and the automatically appended suffix intact.
        let budget = 120;
        let stem;
        const suffix = (media.total > 1 && !template.includes("{index}") ? `_${values.index}` : "") + (resource.sample ? "_[sample]" : "");
        do {
            stem = clean(template.replace(/\{([^{}]+)\}/g, (_, key) => {
                const value = clean(values[key] ?? "");
                return ["text", "displayName", "original", "author"].includes(key) ? [...value].slice(0, budget).join("") : value;
            }));
            budget = Math.floor(budget / 2);
        } while (stem.length + suffix.length > 200 && budget > 0);
        if (!stem) stem = clean(`${values.author}_${values.tweetId || values.original}_${values.index}`);
        if (stem.length + suffix.length > 200) stem = clean(`${values.author.slice(0, 40)}_${values.tweetId || values.original.slice(0, 100)}_${values.index}`);
        if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(stem)) stem = "_" + stem;
        return stem + suffix + "." + extension;
    }
    return {defaults, tokens, validate, filename};
}

// Browse the native filtered grid through its own media links; leave X's
// horizontal multi-image pager and router/history behavior in control.
function createMediaNavigation() {
    const linkSelector = 'a[href*="/status/"][href*="/photo/"],a[href*="/status/"][href*="/video/"]';
    const mediaPath = /^\/([^/]+)\/status\/(\d+)\/(?:photo|video)\/\d+\/?$/;
    let context, view, pending, timer, lastPath, scheduled = false, gridChanged = false;
    function route() { return location.pathname.match(mediaPath); }
    function collect(list) {
        const seen = new Set();
        return [...list.querySelectorAll(linkSelector)].filter(link => {
            const item = link.closest('[role="listitem"]');
            return item?.parentElement === list && !link.closest('article,[role="dialog"],.xdl-owned');
        }).flatMap(link => {
            const url = new URL(link.href, location.href), match = url.pathname.match(mediaPath);
            if (!match || seen.has(match[2])) return [];
            seen.add(match[2]);
            return [{id: match[2], href: url.pathname}];
        });
    }
    function capture(list) {
        const batch = collect(list);
        if (!batch.length) return;
        const key = location.pathname + location.search;
        if (!context || context.key !== key) context = {key, list, items: batch};
        else { context.list = list; merge(batch); }
    }
    function merge(batch) {
        const known = new Map(context.items.map(item => [item.id, item]));
        const before = new Map();
        let added = [];
        for (const entry of batch) {
            const old = known.get(entry.id);
            if (!old) { added.push(entry); continue; }
            old.href = entry.href;
            if (added.length) { before.set(old.id, added); added = []; }
        }
        if (before.size || added.length) context.items = context.items.flatMap(item => [...(before.get(item.id) || []), item]).concat(added);
    }
    function stop(message = "") {
        clearTimeout(timer); pending = null;
        if (view) { view.note.textContent = message; update(); }
    }
    function update() {
        if (!view) return;
        const index = context?.items.findIndex(item => item.id === route()?.[2]) ?? -1;
        view.previous.disabled = Boolean(pending) || index <= 0;
        view.next.disabled = Boolean(pending) || index < 0;
        view.controls.setAttribute("aria-busy", String(Boolean(pending)));
    }
    function nativeLink(id) {
        return [...(context?.list?.querySelectorAll(linkSelector) || [])].find(link => new URL(link.href).pathname.match(mediaPath)?.[2] === id);
    }
    function advance() {
        if (!pending || !view) return;
        const current = route()?.[2];
        if (pending.target && current === pending.target) { stop(); return; }
        if (current !== pending.from) { stop(); return; }
        const index = context.items.findIndex(item => item.id === pending.from);
        const target = context.items[index + pending.step];
        if (!target) return;
        const link = nativeLink(target.id);
        if (!link) { stop("该推文暂未挂载，请返回媒体网格载入后继续"); return; }
        if (pending.target) return;
        pending.target = target.id;
        // Programmatic native link clicks retain the background filter and X's
        // modal-close route, unlike assigning location or fabricating router state.
        link.click();
    }
    function move(step) {
        if (!view || pending) return;
        const id = route()?.[2], index = context.items.findIndex(item => item.id === id);
        if (index < 0 || index + step < 0) return;
        view.note.textContent = "";
        pending = {from: id, step}; update();
        timer = setTimeout(() => stop(pending?.target ? "切换未完成，请重试" : "已到当前已载入列表末尾"), 6000);
        if (!context.items[index + step]) {
            view.note.textContent = "正在载入更早的媒体推文…";
            context.list?.lastElementChild?.scrollIntoView({block: "end"});
        }
        advance();
    }
    function refresh(scope = document, readGrid = true) {
        lastPath = location.pathname;
        if (/\/media\/?$/.test(location.pathname)) {
            if (context && context.key !== location.pathname + location.search) { stop(); context = null; }
            if (readGrid || !context) {
                const lists = new Set();
                const nearest = scope.nodeType === 1 && scope.closest('[role="list"]');
                if (nearest) lists.add(nearest);
                scope.querySelectorAll?.('[role="list"]').forEach(list => lists.add(list));
                for (const list of lists) if (collect(list).length) { capture(list); break; }
            }
        } else if (readGrid && context?.list.isConnected) {
            merge(collect(context.list));
        }
        const match = route();
        const root = match && context?.items.some(item => item.id === match[2]) &&
            [...document.querySelectorAll('[role="dialog"]')].find(node => !node.closest(".xdl-owned") && node.querySelector('img[src*="pbs.twimg.com/media/"],video'));
        if (!root) {
            if (view) { view.controls.remove(); view = null; }
            clearTimeout(timer); pending = null;
            if (!match && !/\/media\/?$/.test(location.pathname)) context = null;
            return;
        }
        if (view?.root !== root || !view.controls.isConnected) {
            view?.controls.remove();
            const controls = document.createElement("div");
            controls.className = "xdl-browse xdl-owned";
            controls.setAttribute("role", "group"); controls.setAttribute("aria-label", "按媒体网格顺序切换推文");
            function arrow(step, label, path) {
                const button = document.createElement("button"); button.type = "button";
                button.className = "xdl-browse-button"; button.title = label; button.setAttribute("aria-label", label);
                button.setAttribute("aria-keyshortcuts", step < 0 ? "ArrowUp" : "ArrowDown");
                button.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
                button.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); move(step); });
                controls.append(button); return button;
            }
            const previous = arrow(-1, "上一条媒体推文（↑，更新）", "m6 14 6-6 6 6");
            const next = arrow(1, "下一条媒体推文（↓，更早）", "m6 10 6 6 6-6");
            const note = document.createElement("span"); note.className = "xdl-browse-note";
            note.setAttribute("role", "status"); controls.append(note);
            controls.addEventListener("pointerdown", event => event.stopPropagation());
            root.append(controls); view = {root, controls, previous, next, note};
        }
        advance(); update();
    }
    function queue(readGrid = false) {
        gridChanged ||= readGrid;
        if (scheduled) return;
        scheduled = true;
        queueMicrotask(() => { scheduled = false; const read = gridChanged; gridChanged = false; refresh(document, read); });
    }
    function changed(changes) {
        if (!context && !/\/media\/?$/.test(location.pathname)) return;
        const gridPage = /\/media\/?$/.test(location.pathname);
        let readGrid = false, viewerChanged = false;
        for (const change of changes) {
            const target = change.target.nodeType === 1 ? change.target : change.target.parentElement;
            if (target?.closest(".xdl-owned")) continue;
            readGrid ||= Boolean(context?.list.contains(target) || gridPage && !target?.closest('[role="dialog"]') &&
                (target?.closest('[role="list"]') || [...change.addedNodes].some(node => node.nodeType === 1 && (node.matches('[role="list"]') || node.querySelector('[role="list"]')))));
            viewerChanged ||= lastPath !== location.pathname || Boolean(route()) && (!view?.root.isConnected || !view.controls.isConnected);
        }
        if (readGrid || viewerChanged) queue(readGrid);
    }
    document.addEventListener("click", event => {
        if (!/\/media\/?$/.test(location.pathname) || event.target.closest(".xdl-owned")) return;
        const list = event.target.closest('[role="listitem"]')?.parentElement;
        if (list?.matches('[role="list"]')) capture(list);
    }, true);
    window.addEventListener("popstate", () => queue());
    window.addEventListener("keydown", event => {
        if (!["ArrowUp", "ArrowDown"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.defaultPrevented) return;
        if (!view?.controls.isConnected || !route() || event.target.isContentEditable || event.target.closest?.('input,textarea,select,[role="textbox"]') ||
            document.querySelector('dialog[open],.xdl-menu') || [...document.querySelectorAll('[role="menu"],[role="dialog"]')].some(node => node !== view.root && node.getClientRects().length && !node.contains(view.root))) return;
        event.preventDefault(); event.stopImmediatePropagation();
        if (!event.repeat) move(event.key === "ArrowUp" ? -1 : 1);
    }, true);
    return {scan: refresh, changed};
}

async function createXDownload() {
    const naming = createNamingRules();
    const storageKey = "xdownload-naming-v1";
    let config = {...naming.defaults, ...await GM.getValue(storageKey, {})};
    if (naming.validate(config)) config = {...naming.defaults};
    const behaviorKey = "xdownload-behavior-v1";
    const behaviorDefaults = {enabled: false, action: "like", saveMethod: "auto"};
    let behavior = {...behaviorDefaults, ...await GM.getValue(behaviorKey, {})};
    behavior.enabled = behavior.enabled === true;
    if (!["like", "repost"].includes(behavior.action)) behavior.action = "like";
    if (!["auto", "task", "page"].includes(behavior.saveMethod)) behavior.saveMethod = "auto";
    function downloadMode() { return GM.info?.downloadMode || (typeof GM_info === "object" ? GM_info.downloadMode : undefined); }
    function downloadAPIAvailable() { return typeof GM.download === "function" || typeof GM_download === "function"; }
    function useDownloadTasks() {
        if (behavior.saveMethod === "page") return false;
        const available = downloadAPIAvailable();
        const mode = downloadMode();
        if (behavior.saveMethod === "auto") {
            const mobile = /Android|EdgA|iPhone|iPad/i.test(navigator.userAgent) || navigator.userAgentData?.platform === "Android";
            return mobile && available && mode === "browser";
        }
        if (!available) throw new Error("当前脚本管理器没有下载接口，请更新油猴并重新授权脚本，或在下载行为设置中选择页面保存。");
        if (mode && mode !== "browser") throw new Error("请在油猴设置中将下载模式改为浏览器 API，并允许下载权限；原生下载模式仍可能弹出确认。");
        return true;
    }
    async function saveMedia(resource, name, url, managed) {
        if (!managed) { downloadBlob(resource.blob, name, url); return; }
        try {
            // Like Sankaku's background download: hand off the original URL and
            // filename directly. The HEAD probe above never transfers the body.
            const details = {url, name, saveAs: false, conflictAction: "uniquify"};
            if (typeof GM.download === "function") {
                await GM.download(details);
            } else {
                await new Promise((resolve, reject) => GM_download({...details, onload: resolve, onerror: reject}));
            }
        } catch (error) {
            const reasons = {
                not_enabled: "油猴的下载功能未启用，请将下载模式设为浏览器 API",
                not_permitted: "油猴尚未取得浏览器下载权限，请在扩展设置中授权",
                not_whitelisted: "该文件扩展名未获油猴允许，请在油猴下载设置中允许 jpg、png、webp、mp4 等媒体类型",
                not_supported: "当前浏览器或脚本管理器不支持下载任务",
                not_succeeded: "下载未完成或已取消",
            };
            const reason = reasons[error?.error] || error?.error || error?.message || String(error);
            const detail = error?.details || "";
            throw new Error(`下载任务失败：${reason}${detail && detail !== reason ? `（${detail}）` : ""}；可在下载行为设置中检查下载权限/扩展名，或手动改用页面保存。`);
        }
    }
    const rootSelector = 'article,[data-testid="tweet"],[data-href*="/status/"],[role="dialog"],li[role="listitem"]';
    const mediaSelector = 'img[src*="pbs.twimg.com/media/"],img[src*="ext_tw_video_thumb/"],img[src*="amplify_video_thumb/"],img[src*="tweet_video_thumb/"],img[src*="/profile_banners/"],video';
    const states = new WeakMap();
    const groupStates = new WeakMap();
    const requests = new Map();
    const running = new Map();
    const interactions = new Map();
    const pending = new Set();
    let scheduled = false;
    let settingsDialog;
    let behaviorDialog;
    let openMenu;
    const mediaNavigation = createMediaNavigation();
    const icons = {
        download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
        check: '<path d="m5 12 4 4L19 6"/>',
        error: '<path d="M12 4v9m0 4v1"/><circle cx="12" cy="12" r="10"/>',
        busy: '<path d="M20 12a8 8 0 1 1-3-6m0-3v4h4"/>',
        chevron: '<path d="m7 10 5 5 5-5"/>'
    };
    function icon(name) { return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`; }
    function element(tag, className, text) {
        const node = document.createElement(tag);
        node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function button(label, handler, className = "xdl-button") {
        const node = element("button", className);
        node.type = "button";
        node.title = label;
        node.setAttribute("aria-label", label);
        node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); handler(event); });
        return node;
    }
    function postPermalink(root) {
        const href = root.getAttribute("data-href") || (root.matches("a[href]") ? root.href : "");
        if (/\/status\/\d+/.test(href)) return href;
        const links = [...root.querySelectorAll('a[href*="/status/"]')].filter(link => link.closest(rootSelector) === root);
        // Jetfuel dates are ordinary permalink anchors, without a <time> element.
        return (links.find(link => link.querySelector("time")) || links.find(link => /\/status\/\d+\/?$/.test(link.pathname)))?.href || "";
    }
    function rootId(root) { return postPermalink(root).match(/\/status\/(\d+)/)?.[1] || null; }
    function control(node) {
        return node.matches("button,[role='button']") ? node : node.querySelector("button,[role='button']") || node;
    }
    function ownRoot(node) {
        let root = node?.closest?.(rootSelector);
        if (!root) return null;
        const id = rootId(root);
        // X can wrap one post in an article, a status-link container and media list items.
        // They share one UI state; a quoted post with a different ID remains independent.
        if (id) {
            let parent = root.parentElement?.closest(rootSelector);
            while (parent && rootId(parent) === id) {
                root = parent;
                parent = root.parentElement?.closest(rootSelector);
            }
        }
        return root;
    }
    function identity(root) {
        const banner = root.querySelector('img[src*="/profile_banners/"]');
        if (banner && !root.matches(rootSelector)) return {id: `banner:${new URL(banner.src).pathname}`, author: location.pathname.split("/")[1], banner: true};
        const link = postPermalink(root) || (root.getAttribute("role") === "dialog" && location.pathname.includes("/status/") ? location.href : "");
        const fallback = root.querySelector('a[href*="/status/"]')?.href || (location.pathname.includes("/status/") ? location.href : "");
        const match = (link || fallback).match(/\/([^/]+)\/status\/(\d+)/);
        return match ? {id: match[2], author: match[1]} : null;
    }
    function domMedia(root, owner) {
        const found = new Map();
        let videoIndex = 0;
        for (const node of root.querySelectorAll(mediaSelector)) {
            const url = node.tagName === "VIDEO" ? node.poster : node.src;
            if (!url) continue;
            const nestedRoot = ownRoot(node);
            const link = node.closest('a[href*="/status/"]')?.href || nestedRoot?.getAttribute("data-href") || "";
            const match = link.match(/\/([^/]+)\/status\/(\d+)/);
            const tweetId = match?.[2] || owner.id;
            const author = match?.[1] || owner.author;
            const key = new URL(url).pathname.replace(/\.[^.\/]+$/, "");
            const video = node.tagName === "VIDEO" || /(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(url);
            if (found.has(key)) {
                if (video) found.get(key).type = "video";
                continue;
            }
            found.set(key, {tweet_id: tweetId, screen_name: author, type: video ? "video" : "photo", preview_url: url,
                download_url: url, index: found.size, type_index: video ? videoIndex++ : 0, media_id: key.split("/").pop()});
        }
        return [...found.values()];
    }
    function findLike(root) {
        const action = [...root.querySelectorAll('[data-engagement-action="like"],[data-testid="like"],[data-testid="unlike"]')]
            .find(node => ownRoot(node) === root);
        if (action) return control(action);
        const heart = [...root.querySelectorAll('svg use,svg[data-icon]')].find(node => {
            if (node.closest(".xdl-owned") || ownRoot(node) !== root) return false;
            const name = node.getAttribute("href") || node.getAttribute("xlink:href") || node.getAttribute("data-icon") || "";
            return /(?:^|#)icon-heart(?:-(?:fill|filled|solid))?$/.test(name);
        });
        if (heart) return heart.closest('button,[role="button"]') || heart.closest("svg");
        const labelled = [...root.querySelectorAll('[data-testid="like"],[data-testid="unlike"],button[aria-label],[role="button"][aria-label]')].find(node => {
            if (ownRoot(node) !== root || node.closest(".xdl-slot")) return false;
            return /\b(?:unlike|like)\b|点赞|點讚|喜欢|喜歡|いいね|me gusta|j’aime|j'aime|gefällt mir/i.test(node.getAttribute("aria-label") || "");
        });
        return labelled ? control(labelled) : null;
    }
    function findLikeSlot(root) {
        const like = findLike(root);
        if (!like) return null;
        let bar = like.parentElement;
        while (bar && bar !== root) {
            if (bar.querySelector(mediaSelector)) return null;
            const slots = [...bar.children].filter(node => !node.classList.contains("xdl-slot") && node.querySelector('svg,button,[role="button"]'));
            if (slots.length >= 3) {
                let slot = like;
                while (slot.parentElement !== bar) slot = slot.parentElement;
                // The complete action (icon and count) must occupy its own slot. Reject
                // ancestors that merely contain a header, media block and a whole toolbar.
                if (slots.includes(slot) && slots.some(node => node !== slot && !node.contains(like))) return {bar, slot, anchor: like};
            }
            bar = bar.parentElement;
        }
        return null;
    }
    function activeEntries(state, entries) {
        const own = entries.filter(media => media.tweet_id === state.id);
        return own.length ? own : entries;
    }
    function singleVisibleTimelinePhoto(state) {
        if (!state.group.classList.contains("xdl-inline") || state.entries) return null;
        const entries = activeEntries(state, state.visible).filter(enabled);
        if (entries.length !== 1 || entries[0].type !== "photo") return null;
        const authorNode = state.root.querySelector('[data-testid="User-Name"] a[href^="/"]');
        const textNode = state.root.querySelector('[data-testid="tweetText"]');
        if (!authorNode || !textNode) return null;
        const dateNode = state.root.querySelector("time[datetime]");
        return [{...entries[0], total: 1,
            display_name: authorNode?.innerText?.trim() || entries[0].screen_name,
            created_at: dateNode?.dateTime || dateNode?.getAttribute("datetime") || undefined,
            tweet_text: textNode?.innerText?.trim() || ""}];
    }
    function render(state, mode = state.mode || "idle", message) {
        state.mode = mode;
        const main = state.main;
        main.innerHTML = icon({idle: "download", busy: "busy", done: "download", error: "error"}[mode]);
        if (mode === "done") {
            const mark = element("span", "xdl-mark");
            mark.setAttribute("aria-hidden", "true");
            mark.innerHTML = icon("check");
            main.append(mark);
        }
        const amount = state.progress || (state.entries ? activeEntries(state, state.entries).length : state.visible.length);
        if (amount > 1 || typeof amount === "string") main.append(element("span", "xdl-count", String(amount)));
        const quote = state.entries && !state.entries.some(media => media.tweet_id === state.id) || !state.visible.some(media => media.tweet_id === state.id);
        if (message !== undefined) state.message = message;
        const title = state.message || (mode === "done" ? "已有下载记录（不代表文件已落盘）；点击重新下载" : quote ? "下载引用推文的媒体" : "下载本条推文的全部媒体");
        const description = [title, state.actionMessage].filter(Boolean).join("；");
        main.title = description;
        main.setAttribute("aria-label", description);
        main.disabled = mode === "busy";
        state.group.dataset.state = mode;
        state.status.textContent = [state.message, state.actionMessage].filter(Boolean).join("；");
    }
    async function load(state) {
        if (state.entries) return state.entries;
        if (state.banner) return state.entries = state.visible.map(media => ({...media, total: 1}));
        let request = requests.get(state.id);
        if (!request) {
            request = API.getTweetMedias(state.id).then(entries => {
                if (!entries.length) throw new Error("未获取到媒体，页面或接口可能已变化。");
                return entries.map(media => ({...media, total: entries.filter(other => other.tweet_id === media.tweet_id).length}));
            });
            requests.set(state.id, request);
            request.catch(() => requests.delete(state.id));
            if (requests.size > 32) requests.delete(requests.keys().next().value);
        }
        state.entries = await request;
        return state.entries;
    }
    function enabled(media) { return media.type === "video" ? settings.videoHandler : settings.imagesHandler; }
    function mediaKey(media) { return `${media.tweet_id}:${media.media_id || new URL(media.download_url).pathname}`; }
    function actionControl(state, action) {
        if (!state.root.isConnected || identity(state.root)?.id !== state.id) throw new Error("推文已离开页面，本次仅下载");
        if (action === "like") return findLike(state.root);
        const node = [...state.root.querySelectorAll('[data-engagement-action="retweet"],[data-testid="retweet"],[data-testid="unretweet"]')]
            .find(node => ownRoot(node) === state.root);
        if (node) return control(node);
        return [...state.root.querySelectorAll('button[aria-label],[role="button"][aria-label]')].find(node =>
            !node.closest(".xdl-owned") && ownRoot(node) === state.root && /\b(?:repost|retweet)\b|转帖|转发|轉帖|轉推|リポスト|リツイート/i.test(node.getAttribute("aria-label"))) || null;
    }
    function actionSelected(node, action) {
        if (!node) return false;
        if (node.getAttribute("aria-pressed") === "true" || node.closest(`[data-testid="${action === "like" ? "unlike" : "unretweet"}"]`)) return true;
        const label = node.getAttribute("aria-label") || "";
        return action === "like" ? /\bunlike\b|取消(?:点赞|喜欢|喜歡)|已(?:点赞|喜欢|喜歡)/i.test(label)
            : /undo (?:repost|retweet)|取消(?:转帖|转发)|撤销(?:转帖|转发)|已(?:转帖|转发)/i.test(label);
    }
    function waitForAction(check, scope = document.body) {
        return new Promise((resolve, reject) => {
            const finish = (error, value) => { observer.disconnect(); clearTimeout(timer); error ? reject(error) : resolve(value); };
            const inspect = () => { try { const value = check(); if (value) finish(null, value); } catch (error) { finish(error); } };
            const observer = new MutationObserver(inspect);
            observer.observe(scope, {subtree: true, childList: true, attributes: true, attributeFilter: ["aria-pressed", "aria-label", "aria-controls", "aria-expanded", "data-testid"]});
            const timer = setTimeout(() => finish(new Error("等待页面互动状态超时，本次不再自动重试")), 2500);
            inspect();
        });
    }
    async function performAction(state, action) {
        const button = actionControl(state, action);
        if (!button) return API.interact(state.id, action);
        if (actionSelected(button, action)) return "已操作，跳过";
        if (button.matches(':disabled,[aria-disabled="true"]')) throw new Error("互动按钮暂不可用，本次仅下载");
        if (action === "like") {
            button.click();
        } else {
            const before = new Set(document.querySelectorAll('[role="menu"],[data-testid="retweetConfirm"]'));
            const opened = button.getAttribute("aria-expanded") !== "true";
            if (opened) button.click();
            try {
                const menu = await waitForAction(() => {
                    const current = actionControl(state, action);
                    const linked = document.getElementById(current?.getAttribute("aria-controls"));
                    if (linked?.getClientRects().length) return linked;
                    return [...document.querySelectorAll('[role="menu"],[data-testid="retweetConfirm"]')].find(menu =>
                        menu.getClientRects().length && (current?.id && menu.getAttribute("aria-labelledby") === current.id ||
                            !before.has(menu) && (menu.matches('[data-testid="retweetConfirm"]') || menu.querySelector('[data-testid="retweetConfirm"]'))));
                });
                const current = actionControl(state, action);
                if (actionSelected(current, action)) return "已操作，跳过";
                const confirm = (menu.matches('[data-testid="retweetConfirm"]') ? menu : menu.querySelector('[data-testid="retweetConfirm"]')) ||
                    [...menu.querySelectorAll('[role="menuitem"]')].find(item => /^(?:转帖|转发|轉帖|轉推|Repost|Retweet|リポスト|リツイート)$/i.test(item.textContent.trim()));
                if (!confirm || confirm.matches('[aria-disabled="true"],[data-disabled]')) throw new Error("未找到普通转发确认项，本次仅下载");
                confirm.click();
            } finally {
                if (opened && button.isConnected && identity(state.root)?.id === state.id && button.getAttribute("aria-expanded") === "true") button.click();
            }
        }
        await waitForAction(() => actionSelected(actionControl(state, action), action), state.root.parentElement || document.body);
        return "已触发；最终状态以 X 页面为准";
    }
    function startInteraction(state) {
        state.actionMessage = "";
        if (!behavior.enabled || state.banner) return;
        const action = behavior.action;
        const label = action === "like" ? "自动点赞" : "自动转发";
        const key = `${action}:${state.id}`;
        let task = interactions.get(key);
        if (!task) {
            task = performAction(state, action);
            interactions.set(key, task);
            task.finally(() => { if (interactions.get(key) === task) interactions.delete(key); }).catch(() => {});
        }
        state.actionMessage = `${label}：处理中`;
        task.then(result => { state.actionMessage = `${label}：${result}`; }, error => { state.actionMessage = `${label}未完成：${error.message}`; })
            .then(() => { render(state); if (openMenu?.state === state) drawMenu(state); });
    }
    function syncHistory(source, changedIds) {
        if (!changedIds.size) return;
        // Update only mounted controls, without retaining removed virtual-list nodes
        // or rescanning posts. Use the full known media list, not a grid thumbnail.
        for (const group of document.querySelectorAll(".xdl-slot")) {
            const state = groupStates.get(group);
            if (!state || state === source || state.busy || identity(state.root)?.id !== state.id) continue;
            const known = source.entries?.filter(media => media.tweet_id === state.id);
            if (!state.entries && state.id === source.id) state.entries = source.entries;
            const entries = (known?.length ? known : activeEntries(state, state.entries || state.visible)).filter(enabled);
            if (!entries.some(media => changedIds.has(media.tweet_id))) continue;
            if (entries.every(media => Features.hasHistory(media))) {
                state.failed = [];
                state.progress = "";
                render(state, "done", "已有下载记录（不代表文件已落盘）；点击重新下载");
            }
            if (openMenu?.state === state) drawMenu(state);
        }
    }
    async function download(state, selected, retry = false) {
        if (state.busy) return;
        state.busy = true;
        state.progress = "…";
        render(state, "busy", "正在获取媒体清单…");
        try {
            let entries = selected || state.entries && activeEntries(state, state.entries) || singleVisibleTimelinePhoto(state) || activeEntries(state, await load(state));
            entries = entries.filter(enabled);
            if (!entries.length) throw new Error("没有启用的可下载媒体，请检查图片/视频设置。");
            useDownloadTasks();
            startInteraction(state);
            const failed = [];
            const changedIds = new Set();
            let success = 0;
            let samples = 0;
            for (const media of entries) {
                state.progress = `${success + failed.length + 1}/${entries.length}`;
                render(state, "busy", `正在获取媒体 ${state.progress}`);
                try {
                    const key = mediaKey(media);
                    let task = running.get(key);
                    if (!task) {
                        delete state.main.dataset.warning;
                        task = Features.downloadEntry(media, state.main);
                        running.set(key, task);
                        task.finally(() => { if (running.get(key) === task) running.delete(key); }).catch(() => {});
                    }
                    const result = await task;
                    samples += Number(Boolean(result?.sample));
                    if (!result?.sample) changedIds.add(media.tweet_id);
                    success++;
                } catch (error) { failed.push({media, error}); }
            }
            state.failed = failed.map(item => item.media);
            state.progress = "";
            if (failed.length) {
                const message = `已发起 ${success} 项，失败 ${failed.length} 项；点击重试失败项。${failed[0].error.message}`;
                render(state, "error", message);
                showDownloadError(message);
            } else {
                render(state, samples ? "error" : "done", `已发起 ${success} 个文件的下载${retry ? "（重试）" : ""}${samples ? `，其中 ${samples} 项为降级图片，未记入原图历史` : ""}；最终结果请查看浏览器下载列表。`);
            }
            syncHistory(state, changedIds);
            if (openMenu?.state === state) drawMenu(state);
        } catch (error) {
            state.progress = "";
            render(state, "error", error.message);
            showDownloadError(error.message);
        } finally { state.busy = false; state.main.disabled = false; }
    }
    function closeMenu() {
        if (!openMenu) return;
        openMenu.state.more.setAttribute("aria-expanded", "false");
        openMenu.node.remove();
        openMenu = null;
    }
    function drawMenu(state) {
        if (!openMenu || openMenu.state !== state) return;
        const menu = openMenu.node;
        menu.replaceChildren();
        if (!state.entries) menu.append(element("div", "xdl-menu-text", "正在获取媒体清单…"));
        else {
            let groupId;
            for (const media of state.entries.filter(enabled)) {
                if (groupId !== media.tweet_id) {
                    groupId = media.tweet_id;
                    menu.append(element("div", "xdl-menu-text", `${groupId === state.id ? "本条推文" : "引用推文"} · @${media.screen_name}`));
                }
                const row = button("下载此媒体", () => { closeMenu(); void download(state, [media]); }, "xdl-menu-item");
                const recorded = Features.hasHistory(media);
                const failed = state.failed?.some(item => mediaKey(item) === mediaKey(media));
                row.textContent = `${media.type_original === "animated_gif" ? "GIF / MP4" : media.type === "video" ? "视频" : "图片"} ${String(media.index + 1).padStart(2, "0")}${failed ? " · 上次失败" : recorded ? " · 有下载记录" : ""}`;
                row.disabled = state.busy;
                menu.append(row);
            }
        }
        const settingsButton = button("下载命名设置", () => { closeMenu(); showSettings(); }, "xdl-menu-item");
        settingsButton.textContent = "下载命名设置";
        menu.append(settingsButton);
        const behaviorButton = button("下载行为设置", () => { closeMenu(); showBehaviorSettings(); }, "xdl-menu-item");
        behaviorButton.textContent = "下载行为设置";
        menu.append(behaviorButton);
        if (state.mode === "error" && state.message) menu.append(element("div", "xdl-menu-text xdl-error-text", state.message));
        if (state.actionMessage) menu.append(element("div", "xdl-menu-text", state.actionMessage));
    }
    let downloadToast;
    function showDownloadError(message) {
        downloadToast?.remove();
        const toast = element("div", "xdl-toast xdl-owned");
        toast.setAttribute("role", "alert");
        const text = element("div", "xdl-toast-message", message);
        const close = button("关闭错误提示", () => { toast.remove(); if (downloadToast === toast) downloadToast = null; }, "xdl-toast-close");
        close.textContent = "×";
        toast.append(text, close);
        document.body.append(toast);
        downloadToast = toast;
    }
    async function toggleMenu(state) {
        if (openMenu?.state === state) { closeMenu(); return; }
        closeMenu();
        const menu = element("div", "xdl-menu xdl-owned");
        menu.setAttribute("aria-label", "媒体下载选项");
        document.body.append(menu);
        openMenu = {node: menu, state};
        state.more.setAttribute("aria-expanded", "true");
        const rect = state.more.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 288)) + "px";
        menu.style.top = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 260)) + "px";
        drawMenu(state);
        try { await load(state); if (!state.busy) render(state); drawMenu(state); }
        catch (error) { if (openMenu?.state === state) { menu.firstChild.textContent = error.message; } render(state, "error", error.message); }
    }
    function fallbackHost(root, owner) {
        // Jetfuel profile media tiles are status-link divs inside div[role=listitem],
        // without a tweet action bar. Keep this separate from posts awaiting a toolbar.
        const grid = /\/media\/?$/.test(location.pathname) && root.matches('[data-href*="/status/"]') &&
            root.closest('[role="listitem"]')?.parentElement?.matches('[role="list"]');
        const tile = grid || root.matches('li[role="listitem"],a[href*="/photo/"],a[href*="/video/"]');
        const viewer = root.getAttribute("role") === "dialog" && !root.querySelector('article,[data-testid="tweet"],time,[contenteditable="true"]');
        if (!owner.banner && !tile && !viewer) return null;
        const media = root.querySelector(mediaSelector);
        return media ? (tile ? root : media.closest('a[href*="/photo/"],a[href*="/video/"]') || media.parentElement) : null;
    }
    function reserveSlot(root, place) {
        const spacers = [...root.querySelectorAll(".xdl-spacer")].filter(node => ownRoot(node) === root);
        if (place) {
            const spacer = spacers.shift() || element("span", "xdl-spacer xdl-inline xdl-owned");
            spacer.setAttribute("aria-hidden", "true");
            spacer.classList.toggle("xdl-large", Boolean(place.anchor.querySelector(".x-engagement-pill.h-10")));
            if (place.slot.nextElementSibling !== spacer) place.slot.after(spacer);
        }
        spacers.forEach(node => node.remove());
    }
    function install(root) {
        if (!root.isConnected || root.closest(".xdl-owned")) return;
        const owner = identity(root);
        let state = states.get(root);
        const visible = owner ? domMedia(root, owner).filter(enabled) : [];
        const place = findLikeSlot(root);
        reserveSlot(root, owner && !visible.length && !state?.busy ? place : null);
        if (!owner || !visible.length) {
            if (state && !state.busy) { state.group.remove(); states.delete(root); }
            return;
        }
        if (state && state.id !== owner.id) { state.group.remove(); states.delete(root); state = null; }
        const host = !place && fallbackHost(root, owner);
        if (!place && !host) {
            // A post whose toolbar is still rendering must not get an overlay over its
            // bookmark, share button or reply composer.
            state?.group.remove();
            return;
        }
        const existing = [...root.querySelectorAll(".xdl-slot")].filter(node => ownRoot(node) === root);
        if (!state) {
            state = existing.map(node => groupStates.get(node)).find(candidate => candidate?.id === owner.id);
            if (state) { states.delete(state.root); state.root = root; states.set(root, state); }
        }
        if (!state) {
            const group = element("div", "xdl-slot xdl-inline xdl-owned");
            const main = button("下载媒体", () => { void download(state, state.failed?.length ? state.failed : undefined, Boolean(state.failed?.length)); });
            const more = button("选择媒体或设置命名", () => { void toggleMenu(state); }, "xdl-button xdl-more");
            more.innerHTML = icon("chevron");
            more.setAttribute("aria-expanded", "false");
            const status = element("span", "xdl-sr");
            status.setAttribute("role", "status");
            group.append(main, more, status);
            group.addEventListener("pointerdown", event => event.stopPropagation());
            state = {...owner, root, group, main, more, status, visible, mode: "idle"};
            states.set(root, state);
            groupStates.set(group, state);
            const own = activeEntries(state, visible);
            if (own.length && own.every(media => Features.hasHistory(media))) state.mode = "done";
        }
        existing.forEach(node => { if (node !== state.group) node.remove(); });
        state.visible = visible;
        if (place) {
            state.group.classList.remove("xdl-fallback");
            state.group.classList.add("xdl-inline");
            state.group.classList.toggle("xdl-large", Boolean(place.anchor.querySelector(".x-engagement-pill.h-10")));
            state.host?.classList.remove("xdl-media-host");
            state.host = null;
            if (place.slot.nextElementSibling !== state.group) place.slot.after(state.group);
        } else {
            // A nested media tile uses the enclosing tweet's action bar whenever one is available.
            const parentRoot = ownRoot(root.parentElement);
            if (parentRoot && findLikeSlot(parentRoot)) { state.group.remove(); states.delete(root); return; }
            state.group.classList.add("xdl-fallback");
            state.group.classList.remove("xdl-inline", "xdl-large");
            if (state.host !== host) state.host?.classList.remove("xdl-media-host");
            state.host = host;
            host.classList.add("xdl-media-host");
            if (state.group.parentElement !== host) host.append(state.group);
        }
        if (!state.busy) render(state);
    }
    function scan(scope) {
        const candidates = new Set();
        const nearest = ownRoot(scope.nodeType === 1 ? scope : scope.parentElement);
        if (nearest) candidates.add(nearest);
        scope.querySelectorAll?.(rootSelector).forEach(node => candidates.add(ownRoot(node)));
        // The photo viewer can consist only of media links and have no article wrapper.
        scope.querySelectorAll?.('a[href*="/photo/"],a[href*="/video/"]').forEach(link => {
            if (!ownRoot(link) && link.querySelector(mediaSelector)) candidates.add(link);
        });
        if (scope.matches?.('a[href*="/photo/"],a[href*="/video/"]') && !ownRoot(scope)) candidates.add(scope);
        scope.querySelectorAll?.('img[src*="/profile_banners/"]').forEach(image => {
            if (!ownRoot(image)) candidates.add(image.closest("a") || image.parentElement);
        });
        for (const root of candidates) install(root);
        if (scope === document) mediaNavigation.scan(scope);
    }
    function owns(node) { return Boolean((node.nodeType === 1 ? node : node.parentElement)?.closest?.(".xdl-owned")); }
    function changed(changes) {
        mediaNavigation.changed(changes);
        for (const change of changes) {
            if (owns(change.target)) continue;
            const root = ownRoot(change.target) || change.target.closest?.('a[href*="/photo/"],a[href*="/video/"],.xdl-media-host');
            if (root) pending.add(root);
            if (!root) for (const node of change.addedNodes) if (node.nodeType === 1 && !owns(node)) pending.add(node);
        }
        if (scheduled || !pending.size) return;
        scheduled = true;
        queueMicrotask(() => {
            scheduled = false;
            const roots = [...pending]; pending.clear();
            for (const root of roots) if (root.isConnected) scan(root);
            if (openMenu && !openMenu.state.group.isConnected) closeMenu();
        });
    }
    function showBehaviorSettings() {
        if (behaviorDialog) { behaviorDialog.querySelector("input").focus(); return; }
        closeMenu();
        const dialog = element("dialog", "xdl-settings xdl-behavior xdl-owned");
        behaviorDialog = dialog;
        dialog.setAttribute("aria-label", "下载行为设置");
        dialog.innerHTML = `<form method="dialog"><div class="xdl-settings-head"><strong>下载行为</strong><button type="button" data-close aria-label="关闭">×</button></div>
<label>保存方式<select name="saveMethod"><option value="auto">自动（手机优先下载任务）</option><option value="task">下载任务（减少手机确认）</option><option value="page">页面保存（备用）</option></select></label>
<p class="xdl-hint" data-download-mode></p>
<p class="xdl-hint">下载任务使用默认下载目录，不主动询问保存位置。需要油猴的浏览器 API 下载模式和下载权限；浏览器强制确认仍由浏览器控制。失败时不会自动切换为页面保存。</p>
<label class="xdl-check"><input name="enabled" type="checkbox">下载开始时自动互动</label>
<label>互动方式<select name="action"><option value="like">点赞</option><option value="repost">转发（非引用）</option></select></label>
<p class="xdl-hint">对下载按钮所在的当前推文操作；下载引用媒体时，也不切换到原推文。已点赞或已转发会跳过。</p>
<p class="xdl-hint">互动失败不影响下载，可在下载按钮提示或菜单中查看结果。媒体网格通过接口互动，背景图不互动。</p>
<p class="xdl-validation" role="status"></p><div class="xdl-settings-actions"><button type="button" data-reset>恢复默认</button><button type="submit" data-save>保存</button></div></form>`;
        document.body.append(dialog);
        const enabled = dialog.querySelector('[name="enabled"]');
        const action = dialog.querySelector('[name="action"]');
        const saveMethod = dialog.querySelector('[name="saveMethod"]');
        const modeNames = {browser: "浏览器 API", native: "原生下载（仍可能弹确认）", disabled: "下载功能已关闭"};
        dialog.querySelector("[data-download-mode]").textContent = `当前脚本管理器：${downloadAPIAvailable() ? modeNames[downloadMode()] || "已提供下载接口" : "未提供下载接口，请更新或授权"}。`;
        const fill = values => { enabled.checked = values.enabled; action.value = values.action; action.disabled = !enabled.checked; saveMethod.value = values.saveMethod; };
        enabled.addEventListener("change", () => { action.disabled = !enabled.checked; });
        dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
        dialog.querySelector("[data-reset]").addEventListener("click", () => fill(behaviorDefaults));
        dialog.addEventListener("close", () => { dialog.remove(); behaviorDialog = null; });
        dialog.querySelector("form").addEventListener("submit", async event => {
            event.preventDefault();
            const values = {enabled: enabled.checked, action: action.value, saveMethod: saveMethod.value};
            const save = dialog.querySelector("[data-save]"); save.disabled = true;
            try { await GM.setValue(behaviorKey, values); behavior = values; dialog.close(); }
            catch (error) { dialog.querySelector(".xdl-validation").textContent = `保存失败：${error.message}`; save.disabled = false; }
        });
        fill(behavior); dialog.showModal();
    }
    function showSettings() {
        if (settingsDialog) { settingsDialog.querySelector("input").focus(); return; }
        closeMenu();
        const dialog = element("dialog", "xdl-settings xdl-owned");
        dialog.setAttribute("aria-label", "下载命名设置");
        dialog.innerHTML = `<form method="dialog"><div class="xdl-settings-head"><strong>下载命名</strong><button type="button" data-close aria-label="关闭">×</button></div>
<label>统一文件名模板<input name="template" spellcheck="false"></label>
<div class="xdl-tokens"></div><label class="xdl-check"><input type="checkbox" name="separate">图片和视频使用不同模板</label>
<div class="xdl-separate"><label>图片模板<input name="imageTemplate" spellcheck="false"></label><label>视频模板<input name="videoTemplate" spellcheck="false"></label></div>
<div class="xdl-fields"><label>日期格式<input name="dateFormat" spellcheck="false"></label><label>时区<select name="timezone"><option value="local">浏览器本地时间</option><option value="utc">UTC</option></select></label><label>正文最多字数<input name="textLength" type="number" min="0" max="120"></label></div>
<div class="xdl-preview" aria-live="polite"></div><p class="xdl-hint">模板填写文件名主体，扩展名按真实格式自动添加。多媒体缺少序号时自动补足；缺失的正文、媒体日期留空，发布时间优先使用推文数据，必要时由推文 ID 计算。</p>
<p class="xdl-validation" role="status"></p><div class="xdl-settings-actions"><button type="button" data-reset>恢复默认</button><button type="submit" data-save>保存</button></div></form>`;
        document.body.append(dialog);
        settingsDialog = dialog;
        let focusedTemplate = dialog.querySelector('[name="template"]');
        const fields = ["template", "separate", "imageTemplate", "videoTemplate", "dateFormat", "timezone", "textLength"];
        const read = () => Object.fromEntries(fields.map(key => {
            const input = dialog.querySelector(`[name="${key}"]`);
            return [key, input.type === "checkbox" ? input.checked : input.type === "number" ? Math.max(0, Math.min(120, Number(input.value))) : input.value];
        }));
        function fill(values) {
            for (const key of fields) { const input = dialog.querySelector(`[name="${key}"]`); if (input.type === "checkbox") input.checked = values[key]; else input.value = values[key]; }
            update();
        }
        function update() {
            const values = read();
            const error = naming.validate(values);
            dialog.querySelector(".xdl-validation").textContent = error;
            dialog.querySelector("[data-save]").disabled = Boolean(error);
            dialog.querySelector(".xdl-separate").hidden = !values.separate;
            if (!values.separate) focusedTemplate = dialog.querySelector('[name="template"]');
            const preview = dialog.querySelector(".xdl-preview"); preview.replaceChildren();
            for (const type of ["photo", "video"]) {
                const media = {tweet_id: "1998123456789012345", screen_name: "artist", display_name: "画师", tweet_text: "冬日速写", type, index: type === "photo" ? 0 : 1, total: 2, created_at: "2026-12-08T00:30:00+08:00"};
                preview.append(element("code", "", naming.filename(media, {name: "original", extension: type === "photo" ? "jpg" : "mp4", lastModifiedDate: "2026-12-07T16:25:00Z"}, values)));
            }
        }
        const labels = ["账号", "显示名称", "推文 ID", "发布时间", "下载时间", "媒体修改时间", "序号", "类型", "原文件名", "正文"];
        naming.tokens.forEach((token, index) => {
            const insert = button(`插入 {${token}}`, () => { focusedTemplate.setRangeText(`{${token}}`, focusedTemplate.selectionStart, focusedTemplate.selectionEnd, "end"); focusedTemplate.focus(); update(); }, "xdl-token");
            insert.textContent = labels[index]; dialog.querySelector(".xdl-tokens").append(insert);
        });
        dialog.querySelectorAll('input[name$="Template"],input[name="template"]').forEach(input => input.addEventListener("focus", () => { focusedTemplate = input; }));
        dialog.addEventListener("input", update);
        dialog.querySelector("[data-reset]").addEventListener("click", () => fill(naming.defaults));
        dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
        dialog.addEventListener("close", () => { dialog.remove(); settingsDialog = null; });
        dialog.querySelector("form").addEventListener("submit", async event => {
            event.preventDefault(); const values = read(); if (naming.validate(values)) return;
            const save = dialog.querySelector("[data-save]"); save.disabled = true;
            try { await GM.setValue(storageKey, values); config = values; dialog.close(); }
            catch (error) { dialog.querySelector(".xdl-validation").textContent = `保存失败：${error.message}`; save.disabled = false; }
        });
        fill(config); dialog.showModal();
    }
    const css = `
.xdl-slot{display:flex;align-items:center;flex-shrink:0;gap:0;position:relative;font:inherit;pointer-events:auto}
.xdl-inline{--xdl-size:36px;--xdl-icon:18.75px;flex:1 1 0%;min-width:var(--xdl-size);height:var(--xdl-size);color:var(--x-fg-secondary,light-dark(#536471,#71767b))}
.xdl-inline.xdl-large{--xdl-size:40px;--xdl-icon:20px}
.xdl-spacer{visibility:hidden;pointer-events:none}
.xdl-inline>.xdl-button{width:var(--xdl-size);min-width:var(--xdl-size);height:var(--xdl-size);padding:0}
.xdl-inline>.xdl-more{position:absolute;inset-inline-start:var(--xdl-size);width:20px;min-width:20px;height:var(--xdl-size);padding:0;opacity:0;transition:opacity .15s}
.xdl-inline:is(:hover,:focus-within)>.xdl-more,.xdl-inline>.xdl-more[aria-expanded=true]{opacity:1}
.xdl-inline>.xdl-button>svg{width:var(--xdl-icon);height:var(--xdl-icon)}
.xdl-inline:is([data-state=idle],[data-state=done])>.xdl-button:not(.xdl-more)>svg{transform:translateY(-1px)}
.xdl-inline>.xdl-more>svg{width:10px;height:10px}
.xdl-inline .xdl-count{display:none}
.xdl-button{appearance:none;border:0;background:transparent;color:inherit;font:inherit;display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:32px;height:34px;padding:6px;border-radius:999px;cursor:pointer;touch-action:manipulation;position:relative}
.xdl-button svg{flex-shrink:0}.xdl-button:hover{color:#1d9bf0;background:color-mix(in srgb,#1d9bf0 12%,transparent)}
.xdl-button:focus-visible{outline:2px solid #1d9bf0;outline-offset:1px}.xdl-button:disabled{cursor:progress;opacity:.7}
.xdl-more{min-width:18px;padding:2px}.xdl-more svg{width:12px}.xdl-count{font-size:12px}.xdl-slot[data-state=error]{color:#e05b43}
.xdl-mark{position:absolute;right:5px;bottom:4px;display:flex;width:10px;height:10px;align-items:center;justify-content:center;border-radius:50%;color:light-dark(#00875f,#1cbf9a);background:var(--x-bg-primary,light-dark(#fff,#15202b));pointer-events:none}.xdl-mark>svg{width:10px;height:10px;stroke-width:2.5}
.xdl-media-host{position:relative}.xdl-fallback{position:absolute;right:8px;bottom:8px;z-index:5;background:light-dark(#fff,#15202b);color:light-dark(#536471,#e7e9ea);border-radius:999px;box-shadow:0 1px 5px #0003}
.xdl-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.xdl-browse{position:absolute;top:max(12px,env(safe-area-inset-top));left:56px;z-index:30;display:flex;align-items:center;gap:6px;pointer-events:auto;color-scheme:dark}
.xdl-browse-button{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;padding:0;border:1px solid #ffffff24;border-radius:999px;background:#000b;color:#d9d9d9;cursor:pointer;touch-action:manipulation}
.xdl-browse-button>svg{display:block;flex-shrink:0}.xdl-browse-button:hover:not(:disabled){background:#333d;color:#fff}.xdl-browse-button:focus-visible{outline:2px solid #1d9bf0;outline-offset:2px}.xdl-browse-button:disabled{opacity:.35;cursor:default}
.xdl-browse-note{font:12px/1.4 system-ui,sans-serif;color:#e7e9ea;background:#000b;border-radius:6px;padding:5px 8px;max-width:min(260px,calc(100vw - 160px))}.xdl-browse-note:empty{display:none}
.xdl-menu,.xdl-settings{color-scheme:inherit;color:light-dark(#0f1419,#e7e9ea);background:light-dark(#fff,#15202b);border:1px solid light-dark(#cfd9de,#536471);border-radius:14px;box-shadow:0 4px 20px #0003;font:14px/1.5 system-ui,sans-serif}
.xdl-menu{position:fixed;z-index:2147483646;width:min(280px,calc(100vw - 16px));padding:8px;max-height:min(65vh,420px);overflow:auto}
.xdl-menu-item{display:block;width:100%;text-align:left;padding:10px;border:0;border-radius:8px;color:inherit;background:transparent;font:inherit;cursor:pointer}.xdl-menu-item:hover{background:light-dark(#eff3f4,#273340)}.xdl-menu-text{padding:8px;color:light-dark(#536471,#a7b5c1)}
.xdl-error-text{color:#c43e2b;white-space:pre-wrap;overflow-wrap:anywhere}
.xdl-toast{position:fixed;z-index:2147483647;left:50%;bottom:max(16px,env(safe-area-inset-bottom));transform:translateX(-50%);display:flex;gap:10px;align-items:flex-start;width:min(560px,calc(100vw - 24px));max-height:40vh;overflow:auto;padding:12px 14px;border:1px solid #e05b43;border-radius:12px;color:light-dark(#3a1711,#ffe8e3);background:light-dark(#fff5f2,#3b211e);box-shadow:0 4px 22px #0004;font:14px/1.45 system-ui,sans-serif;pointer-events:none}.xdl-toast-message{flex:1;white-space:pre-wrap;overflow-wrap:anywhere}.xdl-toast-close{flex:none;border:0;background:transparent;color:inherit;font:22px/1 system-ui;cursor:pointer;pointer-events:auto}
.xdl-settings{padding:20px;width:min(640px,calc(100vw - 24px));max-height:90vh;box-sizing:border-box;overflow:auto;z-index:2147483647}.xdl-settings::backdrop{background:#0006}.xdl-settings form{display:grid;gap:14px}.xdl-settings-head,.xdl-settings-actions{display:flex;justify-content:space-between;align-items:center;gap:12px}.xdl-settings label{display:grid;gap:5px;min-width:0}.xdl-settings .xdl-check{display:flex;align-items:center;gap:8px}.xdl-settings input,.xdl-settings select{box-sizing:border-box;width:100%;min-width:0;padding:9px;background:transparent;color:inherit;border:1px solid light-dark(#b5c1c9,#657785);border-radius:6px;font:inherit}.xdl-settings input[type=checkbox]{width:auto}.xdl-settings button{font:inherit;color:inherit;background:transparent;border:1px solid light-dark(#b5c1c9,#657785);border-radius:8px;padding:7px 12px;cursor:pointer}.xdl-settings button:disabled{opacity:.5}.xdl-fields{display:grid;grid-template-columns:2fr 1fr 1fr;gap:12px}.xdl-separate{display:grid;gap:10px}.xdl-separate[hidden]{display:none}.xdl-tokens{display:flex;gap:5px;flex-wrap:wrap}.xdl-settings .xdl-token{padding:4px 8px;font-size:12px}.xdl-preview{display:grid;gap:6px;padding:12px;background:light-dark(#eff3f4,#273340);border-radius:8px;overflow-wrap:anywhere}.xdl-preview code{font-size:12px}.xdl-hint{margin:0;color:light-dark(#536471,#a7b5c1);font-size:12px}.xdl-validation{margin:0;color:light-dark(#b52520,#ff9985)}
.xdl-behavior{width:min(420px,calc(100vw - 24px))}.xdl-behavior select:disabled{opacity:.5}
@media(max-width:480px){.xdl-fields{grid-template-columns:1fr}.xdl-button{min-width:28px;padding:4px}.xdl-more{min-width:16px;padding:0}.xdl-count{display:none}.xdl-settings{padding:14px}}
@media(pointer:coarse){.xdl-button{min-height:40px}.xdl-settings input,.xdl-settings select{font-size:16px}}
@media(hover:none){.xdl-inline>.xdl-more{opacity:1}}
`;
    addCSS(css);
    void GM.registerMenuCommand("下载命名设置", showSettings);
    void GM.registerMenuCommand("下载行为设置", showBehaviorSettings);
    document.addEventListener("click", event => { if (openMenu && !openMenu.node.contains(event.target) && !openMenu.state.group.contains(event.target)) closeMenu(); });
    document.addEventListener("keydown", event => { if (event.key === "Escape") closeMenu(); });
    window.addEventListener("scroll", closeMenu, true);
    window.addEventListener("resize", closeMenu);
    return {scan, changed, owns, showSettings, useDownloadTasks, saveMedia, filename: (media, resource) => naming.filename(media, resource, config)};
}

})().catch(error => console.error("[XDownload]", error));
