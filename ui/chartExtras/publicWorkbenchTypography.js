// Only the existing Pages inline-style lane; no external files or fonts.
// Child renderer styles, CSP and market-data semantics are independent.
export const PUBLIC_WORKBENCH_TYPOGRAPHY = `
.stock-workbench:has(.public-market-display[data-workbench-typography]) {
  --stock-label-font: -apple-system, BlinkMacSystemFont, Inter, "Noto Sans CJK SC", "PingFang SC", system-ui, sans-serif;
}
.stock-workbench:has(.public-market-display[data-workbench-typography]) .stock-workbench-symbol h1 {
  font-family: var(--stock-label-font); font-size: 19px; font-weight: 650; line-height: 1.18; letter-spacing: -.18px;
}
.stock-workbench:has(.public-market-display[data-workbench-typography]) .stock-workbench-symbol p {
  font-size: 13px; line-height: 1.32;
}
.stock-workbench:has(.public-market-display[data-workbench-typography]) .stock-workbench-tabs [role=tab] {
  min-height: 44px; min-width: 44px; font-size: 13.5px; line-height: 1.25;
}
.stock-workbench:has(.public-market-display[data-workbench-typography]) .stock-workbench-tabs [aria-selected=true] {
  border-bottom-color: transparent;
  background: linear-gradient(#fcd535,#fcd535) center bottom / 28px 3px no-repeat;
  background-origin: border-box;
}
.public-market-display[data-workbench-typography] .stock-display-periods button,
.public-market-display[data-workbench-typography] .stock-workbench-chart-actions button {
  min-height: 44px; min-width: 44px;
  font-family: var(--stock-label-font); font-size: 13px; line-height: 1.25;
}
.public-market-display[data-workbench-typography] .stock-display-periods button {
  color: #929aa5; border-color: transparent; padding-inline: 5px;
}
.public-market-display[data-workbench-typography] .stock-display-periods button[aria-pressed=true] {
  color: #eaecef; font-weight: 650;
}
.public-market-display[data-workbench-typography] .stock-workbench-chart-actions button[aria-expanded=false] { color:#929aa5 }
.public-market-display[data-workbench-typography] .stock-display-window span {font: 12px/1.3 var(--stock-label-font)}
/* The Mac-style minute chart has a 320×334 plot. This cap accommodates
   the narrower card, quote, wrapped caption and the 44px return target
   without inner scrolling or leaving a large blank block before history. */
.public-market-display[data-workbench-typography] .stock-display-fixture-plot[data-minute-geometry=true][data-interactive=true] iframe[data-verified=true] {
  height: clamp(529px, calc(100vw + 196px), 902px);
}
@supports (width: 1cqw) {
  .public-market-display[data-workbench-typography] .stock-display-fixture-plot[data-minute-geometry=true][data-interactive=true] iframe[data-verified=true] {
    height: max(529px, calc(191px + min(676px, 100cqw - 4px) * 1.04));
  }
}
@media (max-width: 520px) {
  .stock-workbench:has(.public-market-display[data-workbench-typography]) {
    width: calc(100% + 12px); margin-inline: -6px; margin-block-start:-6px; border-radius: 0;
  }
  .stock-workbench:has(.public-market-display[data-workbench-typography]) .stock-workbench-symbol {
    padding-inline: 3px; min-height: 48px; gap: 4px;
  }
  .stock-workbench:has(.public-market-display[data-workbench-typography]) .stock-workbench-symbol h1 { font-size: 17px }
  .stock-workbench:has(.public-market-display[data-workbench-typography]) .stock-workbench-tabs { gap:8px; padding-inline:6px }
  .public-market-display[data-workbench-typography] .stock-workbench-controls { padding-inline:4px }
  .public-market-display[data-workbench-typography] .stock-display-periods {
    flex: 0 1 auto; padding-inline: 0; max-inline-size: calc(100% - 104px);
  }
  .public-market-display[data-workbench-typography] .stock-display-periods button { padding-inline: 7px }
  .public-market-display[data-workbench-typography] .stock-workbench-chart-actions { display: contents }
  .public-market-display[data-workbench-typography] .stock-workbench-chart-actions button:last-child { margin-inline-start: auto }
  .public-market-display[data-workbench-typography] .public-market-status[data-mobile-status=true] { padding-inline:7px; min-height:21px }
}
@media (forced-colors: active) {
  .stock-workbench:has(.public-market-display[data-workbench-typography]) .stock-workbench-tabs [aria-selected=true] {
    background: none; border-bottom-color: Highlight;
  }
  .public-market-display[data-workbench-typography] .stock-display-periods button[aria-pressed=true] {
    color: ButtonText; border-bottom-color: Highlight;
  }
}
`
