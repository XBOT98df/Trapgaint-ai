// Branded HTML pages for local OAuth callback servers.
//
// These are served by the loopback HTTP servers that finish an OAuth exchange
// (MCP, Codex/ChatGPT, xAI, Snowflake, DigitalOcean, ...). The functions return
// a fully self-contained HTML string with no external assets, so they work
// offline and drop into any transport (`res.end(...)`, Effect `response.end`,
// etc.).
//
// The mark matches packages/app/public/Trapgaint.svg. Keep its path in sync with the desktop app.

export interface CallbackPageOptions {
  /** Friendly integration name shown as a subtitle, e.g. "xAI", "Snowflake", "MCP". */
  provider?: string
  /** Attempt to close the window shortly after success. Defaults to true. */
  autoClose?: boolean
}

export function success(options?: CallbackPageOptions) {
  const provider = options?.provider
  return renderDocument({
    title: "Authorization successful",
    body: renderCard({
      status: "success",
      headline: "Authorization successful",
      message: provider ? `TrapGaint is now connected to ${escapeHtml(provider)}.` : "TrapGaint is now authorized.",
      footnote: "You can close this window.",
    }),
    script: options?.autoClose === false ? undefined : AUTO_CLOSE_SCRIPT,
  })
}

export function error(detail: string, options?: CallbackPageOptions) {
  const provider = options?.provider
  return renderDocument({
    title: "Authorization failed",
    body: renderCard({
      status: "error",
      headline: "Authorization failed",
      message: provider
        ? `TrapGaint couldn't finish connecting to ${escapeHtml(provider)}.`
        : "TrapGaint couldn't complete authorization.",
      detail,
      footnote: "Close this window and try again from TrapGaint.",
    }),
  })
}

export interface BootstrapOptions {
  /** Same-origin path the in-browser script POSTs the parsed callback to. */
  tokenPath: string
  provider?: string
}

// For flows where the credential arrives in the URL fragment (implicit grant),
// the browser must relay it back to the loopback server. This renders a pending
// page whose script reads the fragment, POSTs it to `tokenPath`, then resolves
// to the success or error state in place.
export function bootstrap(options: BootstrapOptions) {
  return renderDocument({
    title: "Finishing sign-in",
    body: renderCard({
      status: "pending",
      headline: "Finishing sign-in",
      message: options.provider
        ? `Completing your ${escapeHtml(options.provider)} authorization.`
        : "Completing authorization.",
      footnote: "You can close this window once sign-in finishes.",
    }),
    script: bootstrapScript(options),
  })
}

export * as OauthCallbackPage from "./page"

type Status = "pending" | "success" | "error"

function renderCard(input: { status: Status; headline: string; message: string; detail?: string; footnote: string }) {
  const detail = input.detail?.trim()
  return `<main class="card" id="oc-card" data-status="${input.status}" role="status" aria-live="polite">
      <div class="brand">
        <svg aria-hidden="true" viewBox="0 0 1254 1254" fill="currentColor">
          <path fill-rule="evenodd" d="${MARK_PATH}" />
        </svg>
        TrapGaint
      </div>
      <div class="status" aria-hidden="true">
        <span class="icon icon-pending">${ICON_SPINNER}</span>
        <span class="icon icon-success">${ICON_CHECK}</span>
        <span class="icon icon-error">${ICON_CROSS}</span>
      </div>
      <h1 class="headline" id="oc-headline">${escapeHtml(input.headline)}</h1>
      <p class="message" id="oc-message">${input.message}</p>
      <pre class="detail" id="oc-detail"${detail ? "" : " hidden"}>${detail ? escapeHtml(detail) : ""}</pre>
      <p class="footnote" id="oc-footnote">${escapeHtml(input.footnote)}</p>
    </main>`
}

function renderDocument(input: { title: string; body: string; script?: string }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${FAVICON}" />
    <title>${escapeHtml(input.title)} · TrapGaint</title>
    <style>${STYLES}</style>
  </head>
  <body>
    ${input.body}${input.script ? `\n    <script>${input.script}</script>` : ""}
  </body>
</html>`
}

const AUTO_CLOSE_SCRIPT = `setTimeout(function(){try{window.close()}catch(e){}},2500)`

function bootstrapScript(options: BootstrapOptions) {
  return `var PROVIDER=${scriptString(options.provider ?? "")};
var TOKEN_URL=new URL(${scriptString(options.tokenPath)},window.location.origin).href;
(function(){
  var card=document.getElementById("oc-card"),headline=document.getElementById("oc-headline"),message=document.getElementById("oc-message"),detail=document.getElementById("oc-detail"),footnote=document.getElementById("oc-footnote");
  function fail(text){card.dataset.status="error";headline.textContent="Authorization failed";message.textContent=PROVIDER?("TrapGaint couldn't finish connecting to "+PROVIDER+"."):"TrapGaint couldn't complete authorization.";if(text){detail.textContent=text;detail.hidden=false}footnote.textContent="Close this window and try again from TrapGaint."}
  function ok(){card.dataset.status="success";headline.textContent="Authorization successful";message.textContent=PROVIDER?("TrapGaint is now connected to "+PROVIDER+"."):"TrapGaint is now authorized.";detail.hidden=true;footnote.textContent="You can close this window.";setTimeout(function(){try{window.close()}catch(e){}},2500)}
  try{
    var hash=new URLSearchParams((window.location.hash||"").slice(1));
    var search=new URLSearchParams(window.location.search||"");
    var err=hash.get("error")||search.get("error");
    var errDescription=hash.get("error_description")||search.get("error_description");
    var body=err?{error:err,error_description:errDescription||""}:{access_token:hash.get("access_token")||"",expires_in:hash.get("expires_in")||"0",state:hash.get("state")||""};
    fetch(TOKEN_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}).then(function(res){
      if(!res.ok)return res.text().catch(function(){return""}).then(function(t){throw new Error(t||("callback failed ("+res.status+")"))});
      if(err){fail(errDescription||err);return}
      ok();
    }).catch(function(e){fail(String(e&&e.message?e.message:e))});
  }catch(e){fail(String(e&&e.message?e.message:e))}
})()`
}

function scriptString(value: string) {
  return JSON.stringify(value).replaceAll("<", "\\u003c")
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

// Curated subset of OC-2 tokens (packages/ui/src/styles/theme.css). Default is
// light; dark applies via prefers-color-scheme. The [data-theme] selectors let a
// host force a scheme without changing the default.
const LIGHT_VARS = `
    --oc-bg: #f8f8f8;
    --oc-card: #fcfcfc;
    --oc-text-strong: #171717;
    --oc-text-base: #6f6f6f;
    --oc-text-weak: #8f8f8f;
    --oc-border-weak: #e5e5e5;
    --oc-success: #2dba26;
    --oc-error: #ed4831;
    --oc-detail-bg: #fff8f6;
    --oc-detail-border: #fdc3b7;
    --oc-shadow: 0 16px 48px -6px rgba(0,0,0,.10), 0 6px 12px -2px rgba(0,0,0,.05), 0 1px 2px rgba(0,0,0,.06);`

const DARK_VARS = `
    --oc-bg: #101010;
    --oc-card: #161616;
    --oc-text-strong: rgba(255,255,255,.936);
    --oc-text-base: rgba(255,255,255,.618);
    --oc-text-weak: rgba(255,255,255,.422);
    --oc-border-weak: #282828;
    --oc-success: #12c905;
    --oc-error: #fc533a;
    --oc-detail-bg: #28110c;
    --oc-detail-border: #6a1206;
    --oc-shadow: 0 16px 48px -6px rgba(0,0,0,.55), 0 6px 12px -2px rgba(0,0,0,.35), 0 1px 2px rgba(0,0,0,.4);`

const STYLES = `
  :root { color-scheme: light dark;${LIGHT_VARS}
    --oc-font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    --oc-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
  }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {${DARK_VARS} } }
  :root[data-theme="dark"] {${DARK_VARS} }
  :root[data-theme="light"] {${LIGHT_VARS} }

  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px;
    background: var(--oc-bg);
    color: var(--oc-text-base);
    font-family: var(--oc-font-sans);
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  .card {
    width: min(100%, 28rem);
    padding: 2.25rem 2rem 1.75rem;
    background: var(--oc-card);
    border: 1px solid var(--oc-border-weak);
    border-radius: 14px;
    box-shadow: var(--oc-shadow);
    text-align: center;
  }
  .brand {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    margin-bottom: 1.5rem;
    color: var(--oc-text-strong);
    font-size: 1.25rem;
    font-weight: 600;
    letter-spacing: -0.045em;
  }
  .brand svg { width: 2.125rem; height: 2.125rem; }
  .status { display: flex; justify-content: center; margin-bottom: 1.125rem; }
  .icon { display: none; line-height: 0; }
  .icon svg { display: block; }
  .card[data-status="pending"] .icon-pending,
  .card[data-status="success"] .icon-success,
  .card[data-status="error"] .icon-error { display: block; }
  .icon-success { color: var(--oc-success); }
  .icon-error { color: var(--oc-error); }
  .icon-pending { color: var(--oc-text-weak); }
  .headline { margin: 0; font-size: 1.1875rem; font-weight: 500; line-height: 1.3; letter-spacing: -0.012em; color: var(--oc-text-strong); }
  .message { margin: 0.5rem 0 0; font-size: 0.9375rem; color: var(--oc-text-base); }
  .detail {
    margin: 1.25rem 0 0;
    padding: 0.75rem 0.875rem;
    text-align: left;
    font-family: var(--oc-font-mono);
    font-size: 0.8125rem;
    line-height: 1.55;
    color: var(--oc-text-strong);
    background: var(--oc-detail-bg);
    border: 1px solid var(--oc-detail-border);
    border-radius: 8px;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 9.5rem;
    overflow: auto;
  }
  .detail[hidden] { display: none; }
  .footnote { margin: 1.5rem 0 0; font-size: 0.8125rem; color: var(--oc-text-weak); }
  .spinner { animation: oc-spin 0.8s linear infinite; transform-origin: center; }
  @keyframes oc-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
`

// Inline the desktop mark so the callback also works in a standalone CLI with no asset server.
const MARK_PATH = "M606.155 195.815C591.308 195.609 575.972 195.397 562.698 196.028C560.353 196.925 555.716 198.933 555.214 201.467C553.205 211.601 553.6 226.433 553.934 238.976C554.042 243.038 554.144 246.86 554.156 250.205L554.115 352.337C554.121 356.658 554.194 361.656 554.271 366.958C554.485 381.562 554.732 398.464 553.7 409.836C520.018 374.699 486.091 339.797 451.922 305.134L425.169 277.876C420.488 273.071 415.714 267.795 410.767 263.211C405.359 258.199 399.906 254.419 393.343 261.006C380.275 274.123 367.289 287.538 354.199 300.752L320.455 334.795C319.985 335.269 319.208 336.027 318.218 336.992C312.006 343.045 297.439 357.24 298.171 360.574C299.934 368.598 311.749 378.713 317.975 384.805C324.971 391.715 331.929 398.662 338.849 405.648C364.555 431.308 390.088 457.141 415.447 483.144C415.992 483.706 417.013 484.725 418.362 486.072C426.576 494.274 446.963 514.631 446.4 517.937C442.283 519.793 410.462 519.439 395.023 519.267C391.841 519.232 389.354 519.204 387.95 519.205L285.902 519.243C283.61 519.232 281.282 519.19 278.944 519.148C274.621 519.071 270.263 518.992 266.037 519.108C263.843 519.168 261.516 519.084 259.17 518.999C247.883 518.59 236.139 518.165 236.506 533.687C236.987 554.042 236.851 574.4 236.714 594.759C236.6 611.74 236.485 628.721 236.73 645.7C236.748 646.871 236.749 648.377 236.75 650.084C236.755 657.461 236.762 668.606 238.128 672.807C241.981 676.717 251.647 676.735 257.624 676.745C258.108 676.746 258.568 676.747 258.999 676.75L379.9 676.589C381.574 676.588 384.27 676.558 387.641 676.521C405.116 676.329 440.713 675.939 445.947 678.239L446.276 679.108C442.93 684.631 422.675 704.92 417.084 710.682L334.694 795.772C327.701 802.982 320.669 810.155 313.6 817.29C309.301 821.647 304.667 825.949 301.001 830.867C297.337 835.784 300.54 839.66 304.089 843.245C331.843 871.284 360.349 898.597 387.825 926.917C391.244 930.441 394.771 934.267 398.893 936.917C403.49 939.872 408.528 935.537 411.84 932.356C422.458 922.154 432.6 911.36 442.911 900.83C464.862 878.673 486.693 856.398 508.403 834.005C521.679 820.201 538.748 801.196 552.333 788.591C552.951 801.843 552.803 814.551 552.652 827.473C552.594 832.446 552.535 837.451 552.52 842.531L552.531 928.598C552.604 937.471 552.612 946.345 552.556 955.219C552.542 956.435 552.467 957.92 552.383 959.576C551.875 969.61 551.05 985.899 561.584 986.454C573.282 987.072 585.207 987.018 597.009 986.964C599.614 986.952 602.214 986.94 604.803 986.936L688.384 986.909C695.443 986.601 700.981 985.674 701.503 977.169C701.828 971.891 701.798 966.641 701.768 961.367C701.762 960.258 701.756 959.147 701.753 958.035L701.664 924.593L701.662 839.163C701.658 834.232 701.619 829.279 701.579 824.318C701.483 812.147 701.387 799.927 701.802 787.858C716.04 800.828 729.076 815.68 742.574 829.514L811.149 899.042C818.495 906.508 845.513 936.595 853.31 938.148C856.669 937.249 859.622 935.332 862.085 932.922C873.542 921.72 884.88 910.018 896.209 898.692L930.859 864.179C938.958 856.118 948.522 847.604 955.058 838.229C957.812 834.279 954.873 830.698 952.239 827.488C951.709 826.842 951.192 826.212 950.736 825.597C937.076 811.362 923.118 797.374 909.262 783.32L842.171 714.632C834.378 706.674 813.889 686.499 808.766 678.162L809.641 677.938C816.812 676.134 840.116 676.411 854.887 676.586C858.474 676.629 861.558 676.666 863.785 676.665L975.495 676.587C978.911 676.574 982.636 676.756 986.453 676.943C994.532 677.338 1003.03 677.754 1009.89 676.382C1012.94 675.771 1015.5 674.217 1017.29 671.635C1018.71 669.597 1018.7 665.194 1018.81 662.706C1019.35 650.182 1019.13 637.493 1018.91 624.842C1018.8 618.28 1018.69 611.729 1018.68 605.216C1018.68 602.325 1018.74 597.46 1018.82 591.503C1019.13 569.316 1019.63 531.989 1017.59 525.149C1017.14 523.626 1016.79 522.899 1015.43 522.002C1012.81 520.27 1008.2 519.742 1005.05 519.451C994.351 518.46 982.32 518.722 970.72 518.975C965.714 519.084 960.789 519.192 956.085 519.196L859.081 519.303C856.894 519.307 854.28 519.331 851.394 519.357C838.06 519.479 818.943 519.655 809.532 518.169L810.015 517.439C816.645 507.527 837.705 487.294 846.958 477.888L915.722 406.634C928.092 393.982 941.049 381.957 952.791 368.745C958.51 362.311 957.558 357.983 951.943 351.682C946.442 345.508 940.202 339.748 934.319 333.898L907.5 306.788L877.564 276.508C876.927 275.864 876.083 274.969 875.088 273.914C869.016 267.474 857.338 255.089 853.098 257.766C842.983 264.154 826.474 282.932 818.177 291.432L746.27 365.035C733.23 378.513 720.281 392.417 706.936 405.602C705.748 406.777 704.694 407.456 703.022 407.425C701.126 405.158 701.384 396.726 701.551 391.261C701.591 389.96 701.626 388.827 701.625 387.985L701.672 350.865L701.695 247.232C701.705 244.314 701.759 241.12 701.816 237.773C702.019 225.734 702.255 211.733 700.619 201.612C699.573 195.139 680.647 195.636 670.973 195.89C669.46 195.93 668.174 195.964 667.217 195.964L629.03 196.009C621.798 196.031 614.046 195.924 606.155 195.815Z M632.53 396.559C630.889 383.267 630.247 363.541 627.843 351.303C625.452 359.2 626.12 369.547 625.199 377.806C624.065 387.981 622.962 398.131 621.261 408.236C610.909 474.608 577.778 530.694 519.377 565.621C488.597 584.029 453.988 590.499 418.677 593.892C407.578 594.958 391.828 594.985 381.327 596.95C413.253 600.184 439.203 600.197 469.724 608.439C560.06 632.834 614.325 716.881 623.361 806.516C623.823 811.1 626.499 842.78 627.453 845.174L627.995 845.123C629.87 821.336 631.904 800.178 636.667 776.87C655.82 683.155 729.123 609.486 826.055 600.637C842.344 599.149 859.109 598.796 875.506 596.938C854.059 594.218 831.233 593.799 810.445 590.696C758.262 582.813 711.22 554.868 679.335 512.815C653.563 478.976 637.394 438.814 632.53 396.559Z"
const FAVICON = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1254 1254"><style>path{fill:#171717}@media(prefers-color-scheme:dark){path{fill:#fefefe}}</style><path fill-rule="evenodd" d="${MARK_PATH}"/></svg>`,
)

const ICON_CHECK = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.4 2.4 4.6-5.4" /></svg>`

const ICON_CROSS = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></svg>`

const ICON_SPINNER = `<svg class="spinner" viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" opacity="0.2" /><path d="M21 12a9 9 0 0 0-9-9" /></svg>`
