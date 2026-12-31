export const css = `
.mxv, .mxv-entry {
  --ink: var(--dsw-alias-label-primary); --muted: var(--dsw-alias-label-secondary);
  --edge: var(--dsw-alias-border-l2); --accent: var(--dsw-alias-brand-primary);
  --warn: var(--dsw-alias-state-error-primary); --card: var(--dsw-alias-bg-layer-1);
  --tint: color-mix(in srgb, var(--accent) 10%, transparent);
  color:var(--ink); font:inherit; font-size:13px; line-height:1.5;
}
.mxv, .mxv *, .mxv-entry, .mxv-entry * { box-sizing:border-box }
.mxv-entry { display:inline-flex; align-items:center; flex:none; gap:1px }
.mxv, .mxv-row, .mxv-list, .mxv-form { display:flex; flex-direction:column; gap:8px; min-width:0 }
.mxv { border:1px solid var(--edge); background:var(--card); padding:10px 12px; border-radius:14px;
  margin:4px 0; max-height:min(52dvh,440px); overflow:auto; width:100%; overflow-wrap:anywhere; }
.mxv-bar, .mxv-actions { display:flex; flex-wrap:wrap; gap:6px; align-items:center; min-width:0 }
.mxv-space { flex:1 1 auto }
.mxv small { font-size:12px; color:var(--muted) }
.mxv strong { font-weight:600 }
.mxv :is(button,select,textarea), .mxv-entry button { font:inherit; color:inherit; border:1px solid transparent;
  border-radius:8px; background:none; margin:0; padding:4px 8px; min-width:0; max-width:100%; }
.mxv button, .mxv-entry button, .mxv select { display:inline-flex; gap:5px; align-items:center; justify-content:center;
  cursor:pointer; min-height:30px; white-space:normal; line-height:1.35; }
.mxv-entry button { padding:4px; color:var(--muted); min-width:20px }
.mxv-entry .mxv-go { padding-inline:6px; color:var(--accent); font-weight:550 }
.mxv .mxv-primary, .mxv-entry .mxv-active { background:var(--tint); color:var(--accent); font-weight:600 }
.mxv :is(select,textarea), .mxv .mxv-outline { background:var(--dsw-alias-bg-base); border-color:var(--edge) }
.mxv select { max-width:min(100%, 225px); text-overflow:ellipsis }
.mxv textarea { width:100%; resize:vertical; min-height:40px; line-height:1.55; font-size:14px; cursor:text }
.mxv input { accent-color:var(--accent) }
.mxv button:not(:disabled):hover, .mxv-entry button:not(:disabled):hover { background:var(--dsw-alias-bg-layer-2); color:var(--ink) }
.mxv :disabled, .mxv-entry :disabled { opacity:.5; cursor:default }
.mxv :focus-visible, .mxv-entry :focus-visible { outline:2px solid var(--accent); outline-offset:1px }
.mxv .mxv-danger, .mxv-entry .mxv-danger { color:var(--warn) }
.mxv .mxv-stop, .mxv-entry .mxv-stop { color:var(--warn); background:color-mix(in srgb, var(--warn) 9%, transparent) }
.mxv-list { flex:1 1 auto; overflow:auto; overscroll-behavior:contain; min-height:72px; padding:3px; gap:10px }
.mxv-row { gap:4px }
.mxv-row + .mxv-row { border-top:1px solid var(--edge); padding-top:8px }
.mxv-actions { color:var(--muted); font-size:12px; gap:3px }
.mxv-actions button { min-height:27px; padding:3px 5px }
.mxv-compare { display:grid; gap:5px; min-width:0 }
.mxv-compare button { text-align:start; display:grid; grid-template-columns:auto 1fr auto; gap:8px; overflow-wrap:anywhere }
.mxv-compare button:disabled { opacity:1; cursor:default; color:var(--muted) }
.mxv-compare button:not(:disabled) :is(strong,small) { color:var(--accent) }
.mxv-form label { display:flex; gap:6px; align-items:center; flex-wrap:wrap }
.mxv progress { width:100%; height:4px; accent-color:var(--accent) }
.mxv-meter { width:56px; display:flex; gap:3px; height:18px; align-items:center; color:var(--accent) }
.mxv-meter i { flex:1; border-radius:3px; background:currentColor }
.mxv time { font-variant-numeric:tabular-nums; min-width:3.4em }
@media(max-width:560px) {
  .mxv-entry .mxv-label { display:none } .mxv-entry .mxv-go { padding:3px }
  .mxv { padding:8px; gap:6px; max-height:50dvh } .mxv select { max-width:100% }
  .mxv button, .mxv-entry button { min-height:34px } .mxv textarea { font-size:16px }
}
`
