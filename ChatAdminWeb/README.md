This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## ข้อมูล Supabase

หน้า `/supabase-knowledge` ใช้สิทธิ์ Superadmin หรือ Dev ของ ChatAdminWeb สำหรับดู ค้นหา และ Export ทั้ง 7 ตารางใน `public` ที่หน้าเว็บแสดงไว้ ได้แก่ `bot_faqs`, `bot_products`, `platform_shipping_methods`, `platform_shipping_policies`, `platforms`, `shop_files` และ `shopnames` เพิ่ม แก้ไข ลบ และ Import ได้เฉพาะสองตารางแรก

- ตั้ง `SUPABASE_KNOWLEDGE_DATABASE_URL` ใน runtime ของ ChatAdminWeb เป็น PostgreSQL connection string ของโปรเจกต์ที่มีสองตารางนี้ ใช้การตรวจสอบ TLS ของเซิร์ฟเวอร์ (`sslmode=verify-full` และ CA ของโปรเจกต์ถ้าจำเป็น)
- ใช้ database role เฉพาะงานที่อ่านทั้ง 7 ตารางที่ระบุได้ และมีสิทธิ์เขียน ล็อก และใช้ identity sequences เฉพาะ `bot_faqs` กับ `bot_products` ตรวจการมองเห็นแถวภายใต้ RLS ด้วย role นี้ก่อนเปิดใช้ เพื่อให้ผลค้นหา Export และการแทนที่ครอบคลุมครบทั้งชุด
- ชื่อร้านและแพลตฟอร์มใน FAQ และสินค้ามาจากการจับคู่ `source.file` ผ่าน `shop_files`, `shopnames` และ `platforms` จับคู่เฉพาะชื่อไฟล์ที่ตรงและระบุร้านเดียวได้
- ประวัติแอดมินเก็บเหตุการณ์ Export, Import, เพิ่ม, แก้ และลบที่สำเร็จ พร้อมผู้ทำรายการ ตาราง และข้อมูลอ้างอิง เช่น ชื่อไฟล์ จำนวนแถว หรือ ID/คอลัมน์
- Export ดาวน์โหลดทั้งตารางหรือเฉพาะไฟล์ที่เลือก การค้นหาบนหน้าจอไม่จำกัดแถวในไฟล์ Export ใช้ไฟล์ที่ Export จาก FAQ หรือสินค้าเป็นเทมเพลต Import ได้สูงสุด 12 MB และ 25,000 แถวต่อไฟล์
- การแทนที่เลือกหนึ่ง `source.file` ภายในหนึ่งตาราง เก็บ `id` ของแถวเดิมที่มีอยู่ในไฟล์ เพิ่มแถวที่เว้น `id` ว่าง และลบแถวเก่าในชุดเดียวกันที่ไม่มีในไฟล์ ตรวจจำนวนก่อนยืนยัน หากข้อมูลต้นทางเปลี่ยนหลังเปิดตัวอย่าง ระบบให้เปิดตัวอย่างใหม่ ตัวอย่างจะตรวจรูปแบบข้อมูล ส่วนข้อกำหนดเพิ่มเติมที่ตั้งไว้ในฐานข้อมูลจะถูกตรวจตอนบันทึกและทำให้ระบบย้อนกลับทั้งชุดหากไม่ผ่าน
- ทดสอบด้วย `node --import tsx --test scripts/test-supabase-knowledge.ts` จากโฟลเดอร์ ChatAdminWeb
