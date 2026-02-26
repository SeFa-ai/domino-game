# 🎲 Domino — Telefon (Çoxoyunçu)

Real vaxtda çoxoyunçu Azərbaycan dominosu. **Telefon** sistemi ilə.

## 🚀 Railway.app-a Deploy (5 dəqiqə)

### 1. GitHub Repo yarat
```bash
git init
git add .
git commit -m "Domino oyunu"
```
GitHub.com-da yeni repo yarat, sonra:
```bash
git remote add origin https://github.com/SENIN_ADIN/domino-game.git
git push -u origin main
```

### 2. Railway.app-da deploy et
1. **railway.app** saytına gir
2. **"New Project"** → **"Deploy from GitHub repo"**
3. Repo-nu seç
4. Railway avtomatik Node.js aşkarlar və deploy edər
5. **"Generate Domain"** düyməsinə bas → URL alırsan!

### 3. Ətraf mühit dəyişənləri (Environment Variables)
Railway dashboard-da **"Variables"** bölməsinə get:
```
JWT_SECRET=istediyin_uzun_gizli_sozler_buraya
PORT=3000
```

### 4. Hazır!
URL-i dostlarına göndər — hər kəs qeydiyyatdan keçib oynaya bilər!

---

## 💻 Yerli İşlətmə

```bash
# Node.js v18+ lazımdır
npm install
npm start
# → http://localhost:3000
```

---

## 🎮 Oyun Xüsusiyyətləri

| Xüsusiyyət | Təsvir |
|---|---|
| **1v1** | Tək-tək oyun |
| **2v2** | Komanda oyunu |
| **Bot** | Süni intellektə qarşı |
| **Turnir** | 4 oyunçu |
| **Telefon** | Oyun sayı VƏ/VƏ YA nöqtə sistemi |
| **Dostlar** | Axtar, əlavə et, dəvət et |
| **Chat** | Oyun içi mesajlaşma |
| **Statistika** | Oyun tarixi, qalibiyyət faizi |

---

## 📁 Fayl Strukturu

```
domino-game/
├── server.js          # Node.js + Socket.io + SQLite backend
├── package.json       # Dependencies
├── domino.db          # Avtomatik yaranır (verilənlər bazası)
└── public/
    └── index.html     # Tam mobil frontend
```

---

## 🔧 Texniki Stack

- **Backend:** Node.js, Express, Socket.io
- **Verilənlər bazası:** SQLite (better-sqlite3)
- **Auth:** JWT + bcrypt
- **Frontend:** Vanilla JS, CSS3
- **Deploy:** Railway.app (tövsiyə olunur)

---

## 🎯 Telefon Sistemi

Azərbaycan dominosunda "telefon" — müəyyən sayda oyun qazanmaq deməkdir.

İki üsul mövcuddur:
- **Oyun sayı:** İlk X oyunu qazanan telefonu aparır
- **Nöqtə:** X nöqtəyə çatan komanda qazanır
- **Hər ikisi:** Hər hansı biri ilk çatanda
