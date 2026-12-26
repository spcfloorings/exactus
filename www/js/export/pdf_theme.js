// PDF visual theme (reference design 2026-12-25): one navy palette shared by
// both designs (Minimalista / Elegante). The designs keep their own cover
// treatment (full navy cover vs compact navy band) and table density; table
// headers, borders, zebra rows, totals and typography use the same colors.
// Pure module: no DOM, no jsPDF, no storage.

export const PALETTE = Object.freeze({
  navy: [24, 59, 89],
  navyMid: [36, 75, 104],
  navySoft: [88, 117, 138],
  ink: [32, 42, 51],
  text2: [82, 97, 111],
  faint: [120, 144, 163],
  line: [202, 209, 215],
  bg: [244, 246, 247],
  bgGray: [232, 234, 236],
  bgBlue: [216, 224, 230],
  white: [255, 255, 255],
  ok: [38, 101, 73],
  warn: [140, 84, 20],
  danger: [160, 52, 62],
});

function makeNotice(bg) {
  return {
    bg,
    border: PALETTE.line,
    bar: PALETTE.navy,
    title: PALETTE.ink,
    body: PALETTE.text2,
    icon: PALETTE.navy,
    fill: true,
    dashed: false,
  };
}

const ELEGANT_THEME = Object.freeze({
  id: 'elegant',
  coverStyle: 'full',
  title: PALETTE.navy,
  body: PALETTE.ink,
  muted: PALETTE.text2,
  faint: PALETTE.faint,
  accent: PALETTE.navy,
  accentStrong: PALETTE.navy,
  accentSoft: PALETTE.bgBlue,
  accentLine: PALETTE.line,
  headerIcon: PALETTE.navy,
  headingText: PALETTE.navy,
  headingRule: PALETTE.line,
  headingTitleSize: 18,
  kicker: PALETTE.text2,
  subHeadingSize: 10.2,
  runningText: PALETTE.text2,
  runningBrand: PALETTE.navy,
  runningLine: PALETTE.line,
  tableHeaderFill: PALETTE.navy,
  tableHeaderInk: PALETTE.white,
  tableRowLine: PALETTE.line,
  tableZebra: PALETTE.bg,
  tableTotalFill: PALETTE.bgGray,
  tableTotalInk: PALETTE.ink,
  tableFinalFill: PALETTE.navy,
  tableFinalInk: PALETTE.white,
  tableBorder: PALETTE.line,
  tableHeaderMinHeight: 7.2,
  tableRowMinHeight: 5.6,
  tablePadY: 1.5,
  tableFont: 8.2,
  tableHeaderFont: 7.0,
  panelFill: PALETTE.bg,
  panelLine: PALETTE.line,
  divider: PALETTE.line,
  strongRule: PALETTE.navy,
  strongLine: PALETTE.ink,
  noticeWarn: makeNotice(PALETTE.bg),
  noticeInfo: makeNotice(PALETTE.bgBlue),
  noticeError: makeNotice(PALETTE.bgGray),
  footerLine: PALETTE.line,
  footerLeft: PALETTE.text2,
  footerPage: PALETTE.navy,
  frameLine: PALETTE.line,
  frameCorner: PALETTE.navy,
  cornerMarks: true,
  planFrameFill: PALETTE.white,
  warn: PALETTE.warn,
  ok: PALETTE.ok,
  danger: PALETTE.danger,
});

const MINIMAL_THEME = Object.freeze({
  ...ELEGANT_THEME,
  id: 'minimal',
  coverStyle: 'band',
  headingTitleSize: 15,
  subHeadingSize: 9.6,
  tableHeaderMinHeight: 6.4,
  tableRowMinHeight: 5.0,
  tablePadY: 1.2,
  tableFont: 7.9,
  tableHeaderFont: 6.7,
  cornerMarks: false,
});

export function getTheme(design) {
  return design === 'elegant' ? ELEGANT_THEME : MINIMAL_THEME;
}
