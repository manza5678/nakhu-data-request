# ระบบคำขอข้อมูลและรายงาน โรงพยาบาลนาคู (Nakhu Data Request Portal)

ระบบหน้าเว็บสำหรับให้เจ้าหน้าที่โรงพยาบาลนาคูยื่นคำขอข้อมูลและติดตามสถานะรายงานสารสนเทศทางการแพทย์ออนไลน์ โดยไม่เก็บหรือเปิดเผยข้อมูลผู้ป่วยจาก HOSxP บนหน้าเว็บสาธารณะ

## สถาปัตยกรรมระบบ
- **หน้าเว็บ (Frontend)**: Static Web App บน GitHub Pages (`index.html`, `styles.css`, `app.js`, `config.js`)
- **ฐานข้อมูลและ API (Backend)**: Google Sheets + Google Apps Script Web App (`gas/Code.gs`)
- **การแจ้งเตือนขออนุญาต**: ลงนาม HMAC-SHA256 ส่งเข้า OpenBot Webhook Routine ทันทีที่มีคำขอใหม่

## ความปลอดภัยและ PDPA
- ไม่เก็บข้อมูลผู้ป่วยจาก HOSxP ในหน้าเว็บหรือใน Google Sheets
- หน้าติดตามสถานะสาธารณะซ่อนเบอร์โทรศัพท์ อีเมล และนามสกุลเต็มของผู้ขอ
- ไม่ฝังรหัสลับหรือ Signing Secret ในโค้ด (เก็บเฉพาะใน Apps Script `ScriptProperties` และ OpenBot Vault)
