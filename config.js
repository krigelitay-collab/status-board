// הגדרות חיבור.
// API_URL ריק = מצב הדגמה: הנתונים נשמרים רק בדפדפן הזה.
// אחרי פריסת apps-script/Code.gs כ-Web App, להדביק כאן את הכתובת שמסתיימת ב-/exec.
window.BOARD_CONFIG = {
  API_URL: "https://script.google.com/macros/s/AKfycbzXKRMBsCnSbL2_FJvvomKnG4Kx88fltSdPg1wTVv1-XjwZsQJWhDMDspfZyrqBjWn5/exec",
  REFRESH_SECONDS: 120,      // כל כמה שניות כל המסכים מתרעננים (120 = 2 דקות)
  ROTATE_SECONDS: 30,        // כל כמה שניות מסך הטלוויזיה עובר למסך הבא
  STALE_MINUTES: 90          // אחרי כמה דקות בלי עדכון יחידה מסומנת כ"לא עודכנה"
};
