const { createRenderEffect, createRoot } = require("solid-js");
const { classList } = require("solid-js/web");

const el = { classList: { toggle: (cls, val) => console.log("toggle", cls, val) }, className: "" };
createRoot(() => {
  createRenderEffect(() => {
    classList(el, { "hidden xl:block": true });
  });
});
console.log("className:", el.className);
