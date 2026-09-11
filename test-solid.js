const { createRenderEffect, createRoot } = require("solid-js");
const { classList } = require("solid-js/web");

const el = document.createElement("div");
createRoot(() => {
  createRenderEffect(() => {
    classList(el, { "hidden xl:block": true });
  });
});
console.log(el.className);
