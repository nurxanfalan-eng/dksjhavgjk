# 🎬 SyncWatch

Dostlarınızla eyni anda video izləyin. Admin video linkini açır, izləyicilər avtomatik sinxronlanır.

## Xüsusiyyətlər

- 🔐 Admin kodu ilə otaq yaratma (`admin123`)
- 📺 İnternet linkləri dəstəyi (YouTube, Vimeo, Dailymotion, MP4...)
- 🔄 Real-time sinxronizasiya (play/pause/seek anında yayılır)
- 💬 Canlı şərh sistemi (max 10 mesaj, köhnə silinir)
- 🔒 Admin şərhləri kilidləyə bilər
- 📱 Mobil uyğun dizayn
- 👥 İzləyici sayı göstəricisi
- ⚡ Socket.IO WebSocket bağlantısı

## Texnologiya

- Node.js + Express 5
- Socket.IO 4
- Vanilla JS (CDN-siz, heç bir framework)

## Deploy (Render.com)

1. Repo-nu fork edin
2. Render.com-da **New Web Service** yaradın
3. Repo-nu seçin
4. **Build Command:** `npm install`
5. **Start Command:** `npm start`
6. **Port:** `process.env.PORT` (avtomatik)

## İstifadə

1. Saytı açın → Admin kodu daxil edin: `admin123`
2. "Otaq Yarat" düyməsini basın → Otaq kodunu kopyalayın
3. Dostlarınıza otaq kodunu göndərin
4. Dostlar "Otağa Qoşul" bölməsindən kodu daxil edib qoşulur
5. Admin video linkini yuxarı bara yapışdırıb "Yüklə" basır
6. Hamı eyni anda izləyir!

## API

- `POST /api/rooms` — Otaq yarat (code: admin123)
- `GET /api/rooms/:id` — Otaq yoxla
- `POST /api/verify-admin` — Admin kodu doğrula

## Qeydlər

- Video play/pause/seek anında bütün izləyicilərə yayılır
- Şərhlər 10-a çatanda ən köhnəsi silinir
- Admin otaqdan çıxanda video avtomatik dayandırılır
- Bağlantı kəsildikdə avtomatik yenidən qoşulur
