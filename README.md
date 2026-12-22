# نظام ETA ERP — بوابة الفاتورة الإلكترونية المصرية

نظام ERP متكامل من الصفر مبني بـ **Next.js (App Router + TypeScript + Tailwind CSS)** ومربوط بـ **Neon PostgreSQL** وجاهز للنشر مباشرة على **Vercel**، مع **وكيل توقيع محلي لنظام Windows (`agent/`)** يتعامل مع **ETA REST API + USB Token (PKCS#11 / CAdES-BES)** في الخلفية بدون متصفح أو ماوس أو كيبورد.

## المزايا الأساسية
- **إدخال البيانات بـ 3 طرق:**
  1. إنشاء فاتورة يدوية كاملة من الواجهة (`/invoices/new`) مع حساب ضريبة حي وفحص حدود الرقم القومي (`25,000` / `450,000`).
  2. رفع ملفات **Excel / CSV** (`/imports`) مع قالب قابل للتحميل، وربط أعمدة تفاعلي، وتجميع عدة صفوف في فاتورة واحدة متعددة البنود.
  3. استيراد ومزامنة مباشرة من **رابط Google Sheet** (`/imports`) مع حفظ الروابط وإعادة المزامنة بضغطة زر.
- **تخصيص شامل لكل شيء (`/settings`):** بيانات الشركة والفروع وأكواد النشاط، نسخة الوثيقة والنوع الفرعي، بادئة `EGS`، الضرائب الافتراضية (`T1 / V009 / 14%`)، حدود الرقم القومي (`Block / Warn / Off`)، الترقيم الداخلي، قائمة المحافظات والمدن المصرية العشوائية، قوالب الـ Workflow، الألوان واللغة (`AR / EN`)، وإدارة المستخدمين (`Admin / Operator / Viewer`).
- **وكيل التوقيع المحلي (`agent/`):**
  - يتصل بالـ ERP عبر HTTPS باستخدام `Agent API Key` (يُخزَّن مشفّراً كـ hash فقط في قاعدة البيانات).
  - يخزن `ETA Client ID / Client Secret` و`USB Token PIN` محلياً ومشفّرة بـ **Windows DPAPI**.
  - يدعم وضع **Dry-Run** الآمن ووضع **LIVE_PKCS11** للإرسال الرسمي إلى ETA واسترجاع الـ `UUID`.
- **الأمان:**
  - كلمات مرور مشفّرة بـ `scrypt` وجلسات HttpOnly محفوظة hashed في PostgreSQL.
  - إعداد أول حساب مدير يتم مرة واحدة فقط من `/login` (أو عبر متغيرات البيئة `ADMIN_EMAIL` / `ADMIN_PASSWORD`).
  - لا يتم تخزين أي أسرار أو روابط قواعد بيانات داخل المستودع.

## متغيرات البيئة (Environment Variables)
انسخ `.env.example` إلى `.env.local` للتشغيل المحلي، وأضف نفس المتغيرات في Vercel:
- `DATABASE_URL` *(إلزامي)* — رابط Neon PostgreSQL.
- `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` *(اختياري — لإنشاء المدير الأول تلقائياً).*

## التشغيل المحلي
```bash
npm install
npm run db:init
npm run dev
```

## بناء وتشغيل الـ Windows Signing Agent
راجع [`agent/README.md`](agent/README.md).
