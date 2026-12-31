// Custom outline icons for ROMRx +Bodybuilding daily readiness check-in v2 (icons_v2.py).
// Single consistent stroke style (viewBox 0 0 32 32, strokeWidth 2.2, round caps/joins).

export const BB_READINESS_ICONS = {
  'drive-0': '<path d="M8 28H24M10 25Q10 21 13 22Q16 19 19 22Q22 21 22 25Z"/><path d="M16 16C12 13 20 11 16 8C14 6 16 4 17 3"/>',
  'drive-1': '<path d="M16.78 12.00C17.30 15.40 20.23 16.59 21.53 19.65L22.50 18.12C23.48 23.90 22.50 25.26 20.88 27.30C18.60 29.51 13.40 29.51 11.13 27.30C8.85 24.24 9.50 20.50 11.78 16.59C12.10 19.31 13.40 20.16 13.73 19.65C13.73 16.25 15.68 14.55 16.78 12.00Z"/>',
  'drive-2': '<path d="M17.26 3.00C18.10 8.20 22.83 10.02 24.93 14.70L26.50 12.36C28.08 21.20 26.50 23.28 23.88 26.40C20.20 29.78 11.80 29.78 8.13 26.40C4.45 21.72 5.50 16.00 9.18 10.02C9.70 14.18 11.80 15.48 12.33 14.70C12.33 9.50 15.48 6.90 17.26 3.00Z"/>',

  'target-0': '<circle cx="16.00" cy="17.00" r="11.00"/><circle cx="16.00" cy="17.00" r="5.50"/><circle cx="3.00" cy="4.00" r="1.35"/><circle cx="29.00" cy="4.00" r="1.35"/><circle cx="29.00" cy="29.00" r="1.35"/>',
  'target-1': '<circle cx="16.00" cy="17.00" r="11.00"/><circle cx="16.00" cy="17.00" r="5.50"/><circle cx="22.00" cy="17.00" r="1.35"/>',
  'target-2': '<circle cx="16.00" cy="17.00" r="11.00"/><circle cx="16.00" cy="17.00" r="5.50"/><circle cx="16.00" cy="17.00" r="1.35"/>',

  'sleep-0': '<path d="M5 17Q16 20 27 17Q25 23 27 29Q16 26 5 29Q7 23 5 17Z"/><path d="M19 8h4l-4 4h4"/>',
  'sleep-1': '<path d="M5 17Q16 20 27 17Q25 23 27 29Q16 26 5 29Q7 23 5 17Z"/><path d="M11 9h5l-5 5h5"/><path d="M20 5h5l-5 5h5"/>',
  'sleep-2': '<path d="M5 17Q16 20 27 17Q25 23 27 29Q16 26 5 29Q7 23 5 17Z"/><path d="M4 9h6l-6 6h6"/><path d="M13 6h6l-6 6h6"/><path d="M22 3h6l-6 6h6"/>',

  'muscle-0': '<path d="M9 3Q14 2 16 5L17 8Q17 11 13 12L12 18Q16 21 19 18Q24 14 28 18Q31 21 29 26Q28 29 24 29H10Q5 29 4 24V12Q3 9 4 6Q5 3 9 3Z"/><path d="M4 9Q8 11 12 9"/><path d="M20 3Q18 5 20 7Q22 9 20 11M25 2Q23 4 25 6Q27 8 25 10M30 3Q28.5 5 30 7"/>',
  'muscle-1': '<path d="M9 3Q14 2 16 5L17 8Q17 11 13 12L12 18Q16 21 19 18Q24 14 28 18Q31 21 29 26Q28 29 24 29H10Q5 29 4 24V12Q3 9 4 6Q5 3 9 3Z"/><path d="M4 9Q8 11 12 9"/><path d="M24 3Q22 6 24 8Q26 10 24 12"/>',
  'muscle-2': '<path d="M9 3Q14 2 16 5L17 8Q17 11 13 12L12 18Q16 21 19 18Q24 14 28 18Q31 21 29 26Q28 29 24 29H10Q5 29 4 24V12Q3 9 4 6Q5 3 9 3Z"/><path d="M4 9Q8 11 12 9"/>',

  'swap': '<path d="M4 11H27M22 6L27 11L22 16M28 22H5M10 17L5 22L10 27"/>',
  'barbell-minus': '<path d="M2 12H5M5 7H8V17H5ZM8 10H24M24 7H27V17H24ZM27 12H30M10 12H22"/><path d="M11 26H21"/>',
  'barbell-down': '<path d="M2 12H5M5 7H8V17H5ZM8 10H24M24 7H27V17H24ZM27 12H30M10 12H22"/><path d="M16 20V29M12 25L16 29L20 25"/>',
  'pause': '<rect x="8" y="6" width="5" height="20" rx="2"/><rect x="19" y="6" width="5" height="20" rx="2"/>',
  'skip-set': '<rect x="4" y="4" width="24" height="24" rx="5"/><path d="M10 16H22"/>',
  'effort-gauge': '<path d="M4 25A13 13 0 1 1 28 25Z"/><path d="M16 21L22 13M8 15L9 16M16 8V10M25 16L24 17"/><circle cx="16.00" cy="21.00" r="1.20"/>',
  'hidden': '<path d="M3 16Q16 3 29 16Q16 29 3 16Z"/><circle cx="16.00" cy="16.00" r="3.50"/><path d="M5 5L27 27"/>',
  'fuel-link': '<path d="M9 3V12Q9 16 13 16Q17 16 17 12V3M13 3V29M25 29V3Q20 7 20 17H25"/>',
  'day-pump': '<rect x="4" y="8" width="24" height="18" rx="4"/><path d="M10 17H22M10 13V21M22 13V21M7 17H4M28 17H25"/>',
  'calendar-days': '<rect x="4" y="6" width="24" height="22" rx="4"/><path d="M4 13H28M10 3V9M22 3V9M11 19H12M20 19H21M11 23H12"/>',
  'arrow-right': '<path d="M5 16H27M19 8L27 16L19 24"/>',
  'chevron-right': '<path d="M12 6L22 16L12 26"/>',
  'play': '<path d="M10 5L26 16L10 27Z"/>',
} as const

export type BbReadinessIconName = keyof typeof BB_READINESS_ICONS
