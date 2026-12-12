/** Exploded view of a layer. Dashed connectors show where the pieces fit together. */
import type { ReactElement } from "react";

export function LayersDiagram(): ReactElement {
  return <svg viewBox="0 0 360 146" width="100%" height="130" aria-hidden="true">
    <defs>
      <pattern id="grid" width="48" height="24" patternUnits="userSpaceOnUse">
        <path d="M0 0 48 24M48 0 0 24" fill="none" stroke="#dedcf9" strokeWidth=".7" />
      </pattern>
      <linearGradient id="top" x1="0" x2="1" y1="0" y2="1">
        <stop stopColor="#b6afff"/><stop offset="1" stopColor="#6552dc"/>
      </linearGradient>
      <linearGradient id="edge"><stop stopColor="#8778ee"/><stop offset=".5" stopColor="#6451d8"/><stop offset=".501" stopColor="#5545be"/><stop offset="1" stopColor="#7364e4"/></linearGradient>
      <radialGradient id="fade"><stop stopColor="white" /><stop offset="1" stopColor="white" stopOpacity="0" /></radialGradient>
      <mask id="soft"><ellipse cx="180" cy="76" rx="190" ry="105" fill="url(#fade)" /></mask>
      <path id="tile" d="M-57 -3 -6 -29 Q0 -32 6 -29 L57 -3 Q63 0 57 3 L6 29 Q0 32 -6 29 L-57 3 Q-63 0 -57 -3Z" />
      <path id="side" d="M-60 0v7q0 2 3 3l51 26q6 3 12 0l51-26q3-1 3-3V0" />
    </defs>
    <rect width="360" height="146" fill="url(#grid)" mask="url(#soft)" />
    <g fill="none" stroke="#a9a0ee" strokeDasharray="3 4">
      <path d="M52 93 118 60 118 34M307 62 248 92V56M79 55l44 22v31m109-61 41-21" />
    </g>
    <g fill="#fff" stroke="#9d91ee" strokeWidth="1.5">
      <circle cx="52" cy="93" r="3" /><circle cx="307" cy="62" r="3" /><circle cx="79" cy="55" r="3" /><circle cx="273" cy="26" r="3" />
    </g>
    {[102, 79, 56].map((y, index) => <g key={y} transform={`translate(180 ${y})`} strokeLinejoin="round" stroke={index === 2 ? "#6652cf" : "#b2abec"}>
      <use href="#side" fill={index === 2 ? "url(#edge)" : "#e4e0ff"} />
      <use href="#tile" fill={index === 2 ? "url(#top)" : "#f7f6ff"} />
      {index === 2 && <g fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4">
        <path d="m-20 1 17-9 10 5-17 9zM0 10 17 1 12-2M-10 6v-5l17-9" />
      </g>}
    </g>)}
  </svg>;
}
