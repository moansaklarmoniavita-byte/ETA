# ETA Local Signing Agent (Windows)

أداة خفيفة تعمل في الخلفية على Windows (بنفس فكرة `JoeStore-Sahl-Agent.exe`) لربط **نظام الـ ERP السحابي (Vercel + Neon)** مع **الـ USB Token** الخاص بمصلحة الضرائب المصرية عبر **REST API + PKCS#11** — **بدون فتح متصفح وبدون التحكم في الماوس أو الكيبورد**.

## الأمان
- جميع الأسرار (**Agent API Key**، **ETA Client ID**، **ETA Client Secret**، و**USB Token PIN**) يتم حفظها محلياً داخل `%LOCALAPPDATA%\ETA-Signing-Agent\agent_state.db` ومشفّرة بـ **Windows DPAPI** (لا تُفك إلا على نفس حساب Windows).
- لا يتم تخزين الـ Client Secret أو الـ PIN داخل GitHub أو داخل قاعدة البيانات السحابية.

## التشغيل من الكود
```powershell
cd agent
python -m pip install -r requirements.txt
python eta_agent.py
```

## التحويل إلى ملف `.exe` واحد
شغّل `build_exe.bat` وسينتج الملف: `dist\ETA-Signing-Agent.exe`.

## أوضاع التشغيل
1. **DRY_RUN (افتراضي آمن):** يستقبل المهمة من الـ ERP، يبني النص القياسي (Canonical) ويحسب SHA-256، ويرسل النتيجة كـ `dry_run` بدون إرسال فعلي لمصلحة الضرائب.
2. **LIVE_PKCS11:** يجلب OAuth2 Token من `id.eta.gov.eg`، يوقّع الفاتورة بصيغة `CAdES-BES` من الـ USB Token عبر PKCS#11 في الخلفية، ويرفعها على `/api/v1.0/documentsubmissions` ثم يُرجع `UUID` وحالة الفاتورة إلى الـ ERP.

> **مهم:** عند إنشاء نظام ERP على بوابة الضرائب (`+ Register ERP`) انسخ الـ `Client Secret` مباشرة إلى واجهة الإعدادات داخل هذا البرنامج (يظهر مرة واحدة فقط عند الإنشاء). تأكد أيضاً من تثبيت درايفر التوكن (`eps2003csp11.dll` لـ ePass2003 أو مسار DLL الخاص بشركة Egypt Trust).
