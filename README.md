# ChatBotProductMS

ระบบตอบคำถามลูกค้า Shopee สำหรับร้านอุปกรณ์ไอที ใช้ Python FastAPI, Next.js และ MongoDB หน้า Admin ใช้ตรวจแชท จัดการฐานความรู้ ตั้งค่า engine และตรวจคำตอบก่อนส่งต่อ กิจกรรมทดสอบใช้ Test Chat และ Shadow Inbox ส่วน Lazada และ TikTok อยู่ในสถานะ placeholder

| ส่วน | อยู่ที่ |
|---|---|
| Shopee Bot และ API `/chat` | [chatbot/shopeechat](chatbot/shopeechat) |
| Admin console, API, workflow และ Bot Worker | [ChatAdminWeb](ChatAdminWeb) |
| Compose, Dockerfiles และ Caddy | [docker-compose.yml](docker-compose.yml), [docker/](docker), [Admin Dockerfile](ChatAdminWeb/Dockerfile) |
| สคริปต์และชุดทดสอบ | [docs/test](docs/test) |

## เริ่มพัฒนาบนเครื่อง

ใช้ Python 3.11 และ Node.js 20 ตาม Dockerfiles ตั้งการเชื่อมต่อ MongoDB และค่าฝั่ง server ก่อนเปิดหน้า Admin ตาม [คู่มือ Deploy](docs/DEPLOY.md#2-เตรียมไฟล์-env-บน-server-2-ไฟล์) สำหรับ local ค่าที่ชี้ไปยัง MongoDB หรือ Bot ให้ใช้ endpoint ที่เข้าถึงจากเครื่องพัฒนาได้

เปิดเทอร์มินัลแรกจาก root ของ repo เพื่อรัน FastAPI ที่พอร์ต 8010

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt pythainlp rapidfuzz
.venv/bin/python -m uvicorn chatbot.shopeechat.app:app --host 127.0.0.1 --port 8010 --reload
```

เปิดอีกเทอร์มินัลจาก root เพื่อรัน Admin ที่พอร์ต 3000 ตัวแปรของ Next.js สำหรับ local ตั้งใน `ChatAdminWeb/` ผ่านไฟล์ env ที่ทีมจัดให้

```bash
cd ChatAdminWeb
npm ci
npm run dev
```

ตรวจ Bot ด้วย `curl -fsS http://127.0.0.1:8010/health` แล้วดูว่า JSON มี `"ok": true` เปิด Admin ที่ [localhost:3000](http://localhost:3000)

## ทดสอบ

รัน offline suite จาก root ได้โดยไม่ต้องเปิด Bot หรือเชื่อม MongoDB และผู้ให้บริการโมเดล

```bash
.venv/bin/python -m pip install pytest
.venv/bin/python -m pytest docs/test/offline -q
```

ชุด live ต้องมีระบบและ credential สำหรับทดสอบโดยเฉพาะ ตัวรัน `run_fresh_tests.sh` เป็น Bash และมี path เครื่องเดิมกำหนดไว้ ดูรายการชุดทดสอบใน [docs/test/README.md](docs/test/README.md)

## Deploy ด้วย Docker Compose

บริการ default คือ `chatbot-shopee`, `chatadmin-web` และ `caddy` ส่วน MongoDB อยู่ภายนอก Compose และ Bot Worker ใช้ profile `botworker` สำหรับ local canary ให้เตรียมไฟล์ env ฝั่ง server และ `exports/` ตามคู่มือก่อน build [คู่มือ Deploy และ rollback](docs/DEPLOY.md)

## เอกสารระบบ

| เรื่อง | เอกสาร |
|---|---|
| ขอบเขต สถาปัตยกรรม สัญญา API และฟังก์ชัน | [SRS / SSD](docs/SRS_SSD.md) |
| MongoDB, indexes, เจ้าของข้อมูล และ artifacts | [Schema](docs/schema.md) |
| สัญญาข้อมูลที่ sellcenter ส่งเข้า MongoDB | [Sellcenter data schema](ChatAdminWeb/docs/DATA_SCHEMA.md) |
| ขั้นตอนสนทนาและการตรวจคำตอบ | [System workflow](docs/system-workflow.md) |
| กฎก่อนแก้ repo, กฎเฉพาะ Admin และประวัติงาน | [AGENTS.md](AGENTS.md), [ChatAdminWeb AGENTS.md](ChatAdminWeb/AGENTS.md), [Waythrough ledger](docs/waythrough-ledger.md) |

## ส่งออกข้อมูลสินค้า

`export_mongo.py` อ่าน product DB และเขียน JSON หรือ CSV ใต้ `exports/` ให้ใช้บัญชีแบบ read-only และเก็บไฟล์ผลลัพธ์นอก Git [สคริปต์ Export](chatbot/shopeechat/scripts/export_mongo.py)

```bash
.venv/bin/python -m chatbot.shopeechat.scripts.export_mongo --collection ShpProducts --format json
```
