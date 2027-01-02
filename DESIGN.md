---
name: DEMI
description: ส่วนติดต่อระบบสุขภาพภาษาไทยที่สุภาพ เรียบง่าย และยืนยันสถานะอย่างชัดเจน
colors:
  canvas: "#f3f7f5"
  surface: "#ffffff"
  surface-muted: "#eef3f1"
  surface-raised: "#ffffff"
  ink: "#102620"
  muted: "#536b64"
  subtle: "#60736d"
  line: "#d5e0dc"
  line-strong: "#aebfba"
  brand: "#126759"
  brand-strong: "#0b5146"
  brand-muted: "#6e9c93"
  brand-soft: "#dceee9"
  brand-deep: "#0e3c35"
  brand-pale: "#cce2dc"
  brand-bright: "#6fd2ba"
  header-surface: "#dceee9"
  header-border: "#cce2dc"
  header-muted: "#3f5650"
  danger: "#a23a3a"
  danger-soft: "#f9e8e8"
  success: "#176b50"
  success-soft: "#e0f1e9"
  warning: "#805313"
  warning-soft: "#fff3d6"
  info: "#315f74"
  info-soft: "#e5f0f4"
  focus-ring: "#126759"
  navigation-background: "#0e3c35"
  navigation-hover: "#174d45"
  navigation-active: "#dceee9"
typography:
  heading:
    fontFamily: "Noto Sans Thai, Leelawadee UI, Segoe UI, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 700
    lineHeight: 1.22
    letterSpacing: "-0.03em"
  section:
    fontFamily: "Noto Sans Thai, Leelawadee UI, Segoe UI, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Noto Sans Thai, Leelawadee UI, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.65
    letterSpacing: "normal"
  label:
    fontFamily: "Noto Sans Thai, Leelawadee UI, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: "normal"
  action:
    fontFamily: "Noto Sans Thai, Leelawadee UI, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: "normal"
rounded:
  control: "12px"
  panel: "14px"
  dialog: "16px"
  pill: "9999px"
spacing:
  control-height: "48px"
  compact-control-height: "44px"
  app-sidebar: "272px"
  app-header: "72px"
  app-mobile-bar: "56px"
components:
  button-primary:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.surface}"
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "10px 20px"
    height: "48px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "10px 20px"
    height: "48px"
  button-compact:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.surface}"
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "8px 14px"
    height: "44px"
  input-control:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
    height: "48px"
  panel-surface:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "20px"
---

# Design System: DEMI

## Overview

มาตรฐานการเลือกและใช้งานภาพ Concept D กับ Hybrid Navigation ดูที่ [คู่มือ Visual Identity](docs/design/visual-identity.md#current-contract-and-contributor-guide) รวมถึงขนาดภาพและเกณฑ์ตรวจสอบสำหรับแต่ละพื้นผิว

**Creative North Star: “Quiet Clinical Access.”** DEMI เป็นพื้นที่ทำงานด้านสุขภาพที่ให้ผู้ปฏิบัติงานอ่านสถานะและทำงานต่อได้ทันที พื้น canvas สีเขียวเทาอ่อนกับ surface สีขาวทำหน้าที่เป็นพื้นทำงาน ส่วนเขียวเข้มทำหน้าที่เป็นสี authority ของแบรนด์และ navigation

ระบบใช้ hierarchy แบบ operational: page header, local context, bounded sections และ status ที่มีข้อความกำกับ พื้นผิว flat ที่มีเส้นขอบชัดเจนสำคัญกว่าการสร้าง depth ด้วยเงา ไม่มีภาพตกแต่ง, gradient, glass หรือ claim ที่อยู่นอก product truth

**Key Characteristics:**

- พื้นที่ทำงานสว่าง ตัวอักษรเข้ม และการแบ่งส่วนอ่านได้เร็ว
- เขียวเข้มใช้กับ identity, primary action และ navigation authority
- Thai-first copy ที่สุภาพ ตรงไปตรงมา และเป็นกลางต่อทุกบทบาท
- Controls รองรับ touch, focus-visible, pending, disabled และ error state
- Mobile ใช้ bottom tabs และหน้า `/app/more` โดยหน้า More แสดง navigation ที่ project จาก server เช่นเดียวกับ desktop

## Colors

Palette เป็น restrained clinical green: brand ทำหน้าที่เป็น action/authority, neutral ทำหน้าที่เป็นพื้นและเส้นแบ่ง, ส่วน status colors แยกความหมายของ success, warning, danger และ info อย่างชัดเจน

### Primary

- **DEMI Green:** `brand` สำหรับ primary action, active navigation และ identity
- **Deep Authority Green:** `brand-strong` และ `brand-deep` สำหรับ hover, text emphasis และ desktop navigation
- **Soft Green:** `brand-soft`, `brand-pale` และ `brand-muted` สำหรับ selected state, muted action และพื้นที่เน้นเบา

### Neutral

- **Clinical Canvas:** `canvas` เป็นพื้น application
- **Working Surface:** `surface` และ `surface-raised` เป็นพื้น form, panel และ content
- **Muted Surface:** `surface-muted` ใช้กับ secondary grouping และ neutral status
- **Operational Ink:** `ink` เป็น text หลัก; `muted` และ `subtle` ใช้ลดลำดับข้อมูล
- **Quiet Line:** `line` และ `line-strong` เป็น divider, border และ control outline

### Status

- `success` / `success-soft` สำหรับสถานะสำเร็จ
- `warning` / `warning-soft` สำหรับสถานะที่ต้องตรวจสอบหรือรอดำเนินการ
- `danger` / `danger-soft` สำหรับ error และ reconciliation block
- `info` / `info-soft` สำหรับข้อมูลประกอบที่ไม่ใช่ action

**The Authority Color Rule.** ใช้ brand green เมื่อองค์ประกอบสื่อ identity, primary action, active navigation หรือสถานะที่เชื่อถือได้เท่านั้น ไม่ใช้แทนทุกความหมายของ status

## Typography

**Display Font:** ไม่มี display face แยก; ใช้ `Noto Sans Thai` (โหลดผ่าน `next/font`) โดยมี `Leelawadee UI` และ `Segoe UI` เป็น fallback

**Body Font:** `Noto Sans Thai` พร้อม fallback stack เดียวกัน

**Character:** ตัวอักษรมีโครงสร้างชัด สุภาพ และอ่านง่ายในงาน form/table ภาษาไทย น้ำหนัก heading หนักพอให้ scan ได้ แต่ไม่สร้างบุคลิก decorative

### Hierarchy

- **Page title** (700, 1.875rem และ 2.25rem ตั้งแต่ `sm`, line-height ราว 1.22, tracking -0.03em): ชื่อหน้าและจุดเริ่มต้นของการ scan
- **Section title** (600, 1.25rem–1.5rem, line-height ราว 1.35): ชื่อส่วน, panel และ bounded section ที่แบ่งงานเป็นกลุ่ม
- **Body** (400, 1rem, line-height ราว 1.65–1.75): คำอธิบายและข้อความการทำงาน โดยจำกัด prose ให้อ่านง่ายราว 68ch
- **Label / action** (500 สำหรับ label และ 600 สำหรับ primary action, 0.875rem, line-height ราว 1.5): form label, navigation label และข้อความบน control
- **Utility / status** (400–600, 0.75rem–0.875rem; badge และข้อความขั้นตอน 0.875rem): metadata, helper text และ role/context badge โดยใช้สีและ tracking ช่วยลด/เพิ่มลำดับ

น้ำหนักของ `font-semibold` ใน utility layer ใช้เป็น label weight (500) เพื่อไม่ให้ทุกข้อความดูเท่ากัน ส่วน heading และสถานะสำคัญใช้ semantic type class หรือ heading selector ที่หนักขึ้นตามบทบาท

**The Readable-Text Rule (UI-POLISH, UI-FINISH, 2026-12-19).** บนหน้าของผู้ป่วย ผู้ดูแล และ อสม. ข้อความเนื้อหา คำอธิบาย และ label ต้องไม่เล็กกว่า 14px (`text-sm`) ทุกขนาดจอ รวมถึง `StatusBadge` และข้อความใต้ชื่อขั้นตอนใน `RoundStepTimeline` ที่ใช้ร่วมกับเจ้าหน้าที่. `text-xs` (12px) ใช้ได้เฉพาะ: ป้ายใต้ไอคอนของแถบนำทางล่างและ `mobile-workspace-label.tsx` (ไอคอนคู่ข้อความตามแบบแผนของมือถือ), เลขครั้งในวง 28px ของ `round-strip.tsx`, ชื่อเดือนบน tile วันที่ของหน้าแรก, คำอธิบายทางลัดที่แสดงตั้งแต่ `lg` และป้าย “N รูป” บนภาพเนื้อหา. `app/readable-text.test.ts` ตรวจโฟลเดอร์ของหน้าเหล่านี้และ component สองตัวข้างต้น

**The Patient Date Rule (UI-FINISH, 2026-12-19).** วันที่ที่ผู้ป่วยเห็นเป็นวันที่ไทยแบบยาว เช่น “19 ธันวาคม 2569”: ใช้ `formatPatientDateOnly` กับ `Date` และ `formatPatientIsoDate` กับค่า `YYYY-MM-DD` (`app/app/personal/patient-self-care-presentation.tsx`) รวมถึงข้อความใน accessible name. ค่า ISO อยู่ได้เฉพาะใน `dateTime`, ค่าของ `<input type="date">` และข้อมูลที่ส่ง

**The Thai-First Rule.** ใช้ภาษาไทยเป็นภาษาหลักของ UI; English ที่คงไว้ควรเป็นคำเทคนิคที่จำเป็นใน source หรือ provider boundary เท่านั้น

**The Person-Name Rule (2026-12-13).** ชื่อคนห้ามขึ้นบรรทัดใหม่กลางคำ ภาษาไทยไม่มีช่องว่างระหว่างคำ browser จึงตัดคำด้วยพจนานุกรม และชื่อคนมักไม่อยู่ในพจนานุกรม เช่น "สุรชัย" ถูกตัดเป็น "สุร|ชัย"
- ขึ้นบรรทัดใหม่ได้เฉพาะที่ช่องว่างระหว่างส่วนของชื่อ (คำนำหน้า ชื่อ นามสกุล) และระหว่างชื่อกับข้อความรอบข้าง
- ชื่อส่วนใดส่วนหนึ่งจะตัดภายในได้ก็ต่อเมื่อส่วนนั้นส่วนเดียวกว้างกว่ากล่องที่บรรจุ
- ชื่อคนที่เป็น heading, page title (`PageHeader titleIsPersonName`) หรือข้อความหลักของการ์ด/แถวรายการที่ขึ้นบรรทัดได้ ใช้ `PersonNameText` (`src/components/ui/person-name-text.tsx`) ซึ่งแสดงแต่ละส่วนเป็น `inline-block max-w-full`
- heading ที่มีชื่อคนไม่ใช้ `text-balance` เพราะการ balance จะดันจุดตัดเข้าหากลางข้อความ คือกลางชื่อ; คง `break-words` ไว้เป็น fallback กันล้นเท่านั้น
- แถวที่ตั้งใจตัดเป็นบรรทัดเดียวด้วย `truncate` (ellipsis) ไม่ต้องใช้ เพราะไม่ขึ้นบรรทัดอยู่แล้ว

## Layout

Application shell ใช้ layout แบบสองพื้นที่เมื่อ viewport ถึง `lg` (1024px): sidebar คงที่กว้าง 17rem หรือ 4.5rem เมื่อย่อ และ main workspace ยืดหยุ่นตามพื้นที่ที่เหลือ ส่วน mobile ใช้ header สูง 4.5rem, bottom tabs และหน้าเมนู `/app/more`

Main workspace เป็น fluid พร้อม horizontal padding 16px บน mobile, 24px ตั้งแต่ `sm` และ 32px ตั้งแต่ `lg`; vertical page rhythm คือ 32px, 40px และ 48px ตาม breakpoint หน้า feature จำกัด readable width ของตนเองได้เมื่อข้อมูลเป็น form, prose หรือ review detail ส่วน directory, report และ operational workspace ใช้พื้นที่ที่เหลือได้ตามความเหมาะสม

Page hierarchy คือ `PageHeader` → optional local navigation → bounded content sections ใช้ grid เฉพาะเมื่อข้อมูลสัมพันธ์กันจริง Form และ result stack บน mobile และเปลี่ยนเป็น row/grid เมื่อมีพื้นที่เพียงพอ

## Elevation & Depth

ระบบเป็น flat-by-default ใช้ tonal layering และ 1px border เป็น depth หลัก Standard panel ไม่ต้องมี shadow; shadow ใช้เฉพาะ surface ที่ต้องแยกจากพื้นเล็กน้อย และ dialog ที่ลอยเหนือ content

### Shadow Vocabulary

- **Surface:** `0 1px 2px rgb(16 38 32 / 0.06)` สำหรับ selected local navigation และ surface ที่ต้องยกขึ้นเล็กน้อย
- **Raised:** `0 1px 2px rgb(16 38 32 / 0.06), 0 8px 20px rgb(14 60 53 / 0.14)` (`shadow-raised`) สำหรับ tile สีขาวข้างชื่อหน้าใน `PageHeader`, `HomeHero` และ `PublicFormShell` เท่านั้น
- **Floating:** `0 18px 48px rgb(8 35 31 / 0.22)` สำหรับ dialog หรือ interaction ที่ลอยเหนือหน้า

Focus ใช้ 4px `focus-ring` พร้อม offset บนพื้นหัวหน้าใช้ `ring-offset-header-surface` ส่วน desktop navigation พื้น `brand-deep` ใช้ `brand-bright` เพื่อให้ contrast ถึง 3:1

**The Flat-By-Default Rule.** เริ่มจาก background + border + whitespace ก่อนเพิ่ม shadow; elevation ต้องสื่อ interaction hierarchy ไม่ใช่เพิ่มความสวยงามเฉย ๆ

## Shapes

Form controls ใช้ corner 12px (`control`), panel ใช้ 14px (`panel`) และ dialog ใช้ 16px (`dialog`) Status badge ใช้ pill เต็มรูปแบบเฉพาะเมื่อเป็น status/role chip

เส้นขอบ 1px เป็น recurring silhouette ของ form, panel, table และ list; ไม่มี clipping หรือ decorative geometry ใน protected shell รูปทรงทั้งหมดควรรู้สึก tactile แต่ไม่ playful

## Components

### Buttons

- **Shape:** มุมโค้ง control (12px), primary/default สูง 48px และ compact สูงอย่างน้อย 44px
- **Primary:** brand background, white text, padding 10px 20px, น้ำหนัก label 600
- **Secondary:** surface background, line-strong border และ ink text; hover เปลี่ยน border/text ไปทาง brand
- **Ghost:** ไม่มีพื้นเริ่มต้น ใช้ brand text และ soft hover surface
- **Danger:** danger background และ white text สำหรับ destructive/rejection action
- **Hover / Focus:** transition สีสั้น, focus-visible ring 4px จาก focus-ring และ offset 2px; disabled ต้องมองเห็นและป้องกัน action

### Inputs / Fields

- **Style:** สูง 48px, surface background, line border, control radius, padding แนวนอน 16px และ body text 16px
- **Focus:** border เปลี่ยนเป็น action-primary พร้อม focus-ring 4px
- **Error / Disabled:** aria-invalid ใช้ danger border/ring; disabled ใช้ muted surface และ muted text โดยยังรักษา native semantics
- **Select:** ใช้ native select และ label association เดิม ไม่มี custom dropdown layer
- **Search (SEARCH-INPUT, 2026-11-21):** ช่องค้นหาทุกช่องใช้ `SearchInput` (`src/components/ui/search-input.tsx`) เท่านั้น ห้ามใช้ `type="search"` ตรง ๆ และห้ามจัดสไตล์ปุ่มล้างของเบราว์เซอร์ (`::-webkit-search-cancel-button` ถูกซ่อนใน `app/globals.css` เพราะพื้นที่กดของ pseudo-element ใหญ่กว่าที่วาดไม่ได้). ช่องสูง 48px คงที่ทั้งตอนพิมพ์และล้าง เว้น `pe-12` ไว้ให้ปุ่มล้าง ซึ่งเป็นปุ่มจริง 48×48 ชิดขอบท้ายช่อง ไม่มีกรอบ/พื้น ไอคอน X 20px สี text-muted; hover/focus-visible เป็นวงกลม 32px bg-surface-muted พร้อม focus-ring 4px; `aria-label` “ล้างคำค้นหา”; แสดงเฉพาะเมื่อมีค่าและไม่ disabled/readOnly. กดล้างหรือ Escape แล้วโฟกัสกลับที่ช่อง; combobox ที่ใช้ Escape ปิดรายการตั้ง `clearOnEscape={false}`. ฟอร์ม GET แบบ uncontrolled ที่เปิดหน้ามาพร้อมคำค้นหาจะส่งฟอร์มให้ทันทีเมื่อล้าง เพื่อให้ผลลัพธ์กลับเป็นทั้งหมด ส่วน layout ของ wrapper ใช้ `containerClassName` (`app/search-input-guard.test.ts`, `src/components/ui/search-input.test.tsx`)
- **File (FILE-INPUT, 2026-12-20):** ช่องเลือกไฟล์ทุกช่องใช้ `FileInput` (`src/components/ui/file-input.tsx`) เท่านั้น ห้ามใช้ `type="file"` ตรง ๆ และห้ามจัดสไตล์ปุ่มเลือกไฟล์รายหน้า. กล่องเป็น surface background, line border, control radius, สูงอย่างน้อย 48px, padding แนวนอน 12px และข้อความ 14px; focus-visible เป็น focus-ring 4px; aria-invalid ใช้ danger border. ปุ่มเลือกไฟล์พื้น brand-soft ตัวอักษร brand-strong ไม่มีกรอบ สูงอย่างน้อย 36px; hover เป็น brand-pale. Disabled ใช้ muted surface และ muted text ปุ่มจางลงเหลือ 60% พร้อมเคอร์เซอร์ not-allowed. ข้อความบนปุ่มเป็นของเบราว์เซอร์ตามภาษาเครื่อง ไม่สร้างปุ่มเอง ส่วน `className` ใช้กับ layout เท่านั้น (`app/file-input-guard.test.ts`, `src/components/ui/file-input.test.tsx`)
- **Save conflict (SAVE-CONFLICT, 2027-01-02):** เมื่อ server ปฏิเสธการแก้ไขเพราะ version ไม่ตรง ต้องคงค่าที่กรอกไว้และปิดการบันทึก (รวมปุ่ม Enter) จนกว่าจะอ่านค่าและ version ล่าสุดในหน้าเดิม และผู้ใช้เลือกว่าจะใช้ค่าที่บันทึกไว้หรือค่าที่แก้ไข. ห้ามโหลดทั้งหน้าจนค่าที่กรอกหาย ห้ามเปลี่ยน version โดยไม่แจ้ง และห้ามบอกว่าข้อมูลถูกเปลี่ยนก่อนอ่านค่าล่าสุดแล้ว. ไม่ใช้ Toast กับ conflict นี้ เพราะบนมือถือจะบังปุ่มแก้ไข. focus ที่หลุดเพราะฟอร์มถูก lock ย้ายไปที่คำตอบ (`src/components/ui/use-lost-focus.ts`). ตัวอย่าง: `app/app/settings/contact-settings-form.tsx`
- **Save state (SAVE-STATE, 2026-11-18):** ฟอร์มแก้ไขที่ยังอยู่บนหน้าหลังบันทึกต้องเปิดปุ่ม submit เฉพาะเมื่อมีการแก้ไขที่ยังไม่บันทึก (`useFormDirty` ใน `src/components/ui/use-form-dirty.ts` หรือ dirty เทียบค่าที่บันทึกแล้วสำหรับ controlled input); ข้อความสำเร็จซ่อนทันทีเมื่อผู้ใช้แก้ไขต่อ และ ERROR ยังคงสถานะ dirty ให้ลองใหม่ได้. ฟอร์มสร้างรายการหรือ transition ต้อง lock, reset, unmount หรือ navigate เมื่อ SUCCESS. ห้ามแสดงข้อความสำเร็จข้างปุ่ม submit ที่ยังกดได้โดยถือข้อมูลชุดเดิม (`app/app/save-state-dirty-gate.test.tsx`)

### SEARCH-FILTER-HIERARCHY

- หน้าไดเรกทอรีและหน้าเลือกบุคคลที่เริ่มงานด้วยการค้นหาแสดงช่องค้นหาทันทีทุกขนาดพื้นที่ วางปุ่มส่งติดกับ `SearchInput` ที่ยืดรับพื้นที่หลัก กด Enter เพื่อส่งได้ ใช้โหมดเริ่มต้นตามสัญญาของหน้านั้น ผู้ใช้ค้นหาได้โดยไม่ต้องเปิดตัวกรอง
- การค้นหาชื่อหรือ HN ใช้ radio แบบแบ่งช่วงเมื่อมีพื้นที่พอ กรณีมีตัวเลือกเพิ่มเติมหรือพื้นที่จำกัดใช้ตัวควบคุมเดิมที่เข้าถึงได้ แสดงตัวเลือกที่เลือกและอัปเดตป้ายกำกับ ตัวอย่าง ข้อความช่วย และข้อจำกัดพร้อมกันเมื่อเปลี่ยนโหมด โหมดใหม่เริ่มด้วยช่องว่าง ยกเว้นเมื่อกลับมาโหมดของคำค้นที่ใช้อยู่ ให้คืนคำค้นนั้น การเปลี่ยนโหมดและการพิมพ์เป็นฉบับร่างและไม่ส่งคำขอ เมื่อโหมดหรือคำค้นต่างจากเกณฑ์ที่ใช้จริง ให้แสดงข้อความใกล้ช่องค้นหาโดยไม่ประกาศทุกครั้งที่พิมพ์ ใช้การตัดช่องว่างหัวท้ายตามการอ่านเกณฑ์ของหน้า การส่งคำค้นที่เท่ากับเกณฑ์เดิมหลังตัดช่องว่างจะคืนข้อความในช่องให้ตรงกับค่าที่ใช้จริงแม้ URL ไม่เปลี่ยน
- ใช้ส่วนตัวกรองรองที่เปิดปิดได้ตามลักษณะงาน แสดงจำนวนและชื่อของตัวกรองที่ใช้ภายนอกส่วนพับ พร้อมทางลบรายตัวเมื่อเหมาะสม ตัวนับไม่นับโรงพยาบาล หน้า หรือโหมดค้นหา แสดงข้อความ “ยังไม่ได้ใช้ตัวกรอง” ข้างปุ่มเปิดปิดเมื่อค่าร่างต่างจากค่าที่ใช้จริง แม้พับอยู่ก็ยังเห็นข้อความและเปิดกลับมาแก้ร่างเดิมได้ ใช้ปุ่มยืนยันตัวกรองแยกจากการส่งคำค้น แต่ละฟอร์มส่งค่าร่างของตนพร้อมค่าที่ใช้จริงของอีกฟอร์ม และเก็บร่างของอีกฟอร์มในขอบเขตเดิม แสดงข้อผิดพลาดให้เห็นแม้ตัวกรองพับอยู่
- วางขอบเขตโรงพยาบาลก่อนการค้นหา ระบุชื่อโรงพยาบาลที่กำลังใช้งานและสถานะดูอย่างเดียวหรือคำอธิบายสิทธิ์เดิมให้ชัดเจน การเลือกโรงพยาบาลใช้ขั้นตอนของแต่ละงานและผ่านการตรวจสิทธิ์เดิมบนเซิร์ฟเวอร์
- ปุ่มล้างในช่องใช้สัญญา `SEARCH-INPUT` การล้างคำค้นที่ใช้อยู่คงโหมดและตัวกรอง การล้างตัวกรองคืนค่าร่างตัวกรองและคงคำค้นกับโหมดที่ใช้จริง ส่วนการลบรายตัวแก้เฉพาะตัวกรองที่เลือกในผลลัพธ์ ล้างทั้งหมดคืนโหมดเริ่มต้น (NAME สำหรับไดเรกทอรีผู้ป่วย) และล้างทั้งร่างและเกณฑ์ที่ใช้ โดยคงโรงพยาบาลและแท็บผู้ใช้ แม้ URL เดิมไม่มีเกณฑ์ให้ล้าง เมื่อส่งหรือล้างเกณฑ์ให้เริ่มที่หน้าแรกโดยไม่ส่งเลขหน้าหรือ cursor ใช้ผลจากเซิร์ฟเวอร์สำหรับตัวนับและสรุปตัวกรอง เมื่อเปลี่ยนโรงพยาบาลหรือเมื่อย้อนหรือเดินหน้าด้วยเบราว์เซอร์ ให้คืนค่าร่างตามเกณฑ์ของขอบเขตและหน้าที่เปิด
- จัดด้วยพื้นที่ `workspace` ที่เหลือหลังหักแถบข้างทั้งแบบย่อและขยาย คงเป้ากด 48px ตามมาตรฐาน แสดงโฟกัสชัดเจน และให้ชื่อไทย ชื่อโรงพยาบาล และ HN ยาวตัดบรรทัดโดยไม่ทำให้หน้าล้น แจ้งเฉพาะตัวนับผลลัพธ์ที่เปลี่ยน และแยกยอดภาพรวมออกจากยอดตามเงื่อนไข
- ใช้ลำดับนี้เฉพาะงานที่เริ่มจากการค้นหา คิวปฏิบัติงานและขั้นตอนยืนยันตัวตนให้ยึดลำดับและข้อป้องกันของงานเดิม

### Cards / Containers

- **Panel:** surface, 1px line border, panel radius และ padding 20px บน mobile/28px ตั้งแต่ `sm`
- **Use:** bounded form, Hospital context, grouped results และ critical status
- **Avoid:** ไม่ห่อทุก heading/paragraph ด้วย panel; ใช้ whitespace, heading และ divider เมื่อ containment ไม่ช่วยการอ่าน
- **กรอบเดียวต่ำกว่า `lg` (M6, 2026-12-17):** ต่ำกว่า `lg` ระหว่าง gutter ของหน้ากับช่องกรอกของฟอร์มมีพื้นที่มีกรอบได้ไม่เกินหนึ่งชั้น component ที่วาดการ์ดเองต้องไม่วาดเมื่ออยู่ใน Panel แล้ว: ส่ง `surface="nested"` (`SurfaceMode`, `SURFACE_NESTED_BELOW_LG_CLASS_NAME` ใน `src/components/ui/panel.tsx`) ซึ่งถอดขอบ พื้น และ padding ต่ำกว่า `lg` เท่านั้น ค่าเริ่มต้น `"card"` และ desktop ไม่เปลี่ยน แถวซ้ำในฟอร์มใช้เส้นคั่นแทนกรอบ กรอบของตัวควบคุมเอง (input, ตัวเลือก) และ `StickyActionBar` ไม่นับ

### ListRow (MOB-M4A, 2026-11-30)

- **Use:** รายการลิงก์ไปหน้าอื่นที่สแกนได้เร็ว (`ListSection` + `ListRow`, `src/components/ui/list-row.tsx`) แทนการ์ดหลายใบ
- **ListSection:** หัวข้อ h2 (`text-lg font-semibold`) ไม่บังคับ แล้วเป็น `<ul>` เดียวมีขอบ 1px มุม panel พื้น surface และเส้นคั่นระหว่างแถว
- **ListRow:** ทั้งแถวเป็นลิงก์เดียว สูงอย่างน้อย 64px padding 16px/12px focus ring แบบ inset; ซ้ายเป็นไอคอน (`MobileNavigationGlyph`, aria-hidden) บนช่อง 40×40 มุม control สีตาม tone — brand (`brand-soft`/`brand-strong`), warning (`warning-soft`/`warning`), info (`info-soft`/`info`), neutral (`surface-muted`/`text-muted`) ทุกคู่ contrast ≥ 3:1; ชื่อแถว 15px ตัวหนา บรรทัดรองเป็น `text-sm text-text-muted` และข้อความอยู่บนพื้น surface เสมอ; ขวาเป็นลูกศร (aria-hidden)
- **Accessibility:** ชื่อของลิงก์คือชื่อแถวตามด้วยบรรทัดรอง ไม่ใช้ `aria-label` ทับ และไม่มีปุ่มหรือลิงก์ซ้อนในแถว

### Status / Alerts

- **StatusBadge:** pill ขนาดเล็ก (14px, padding 12px/4px, สูงราว 27px) สำหรับ role, count และสถานะที่ scan ได้เร็ว โดยใช้ semantic success/warning/danger/info/neutral variant
- **Alert:** panel-like bounded message สำหรับ result, warning, error, reconciliation และ info พร้อมข้อความที่อธิบายความหมาย
- Status color ต้องมีข้อความหรือ label เสมอ ไม่ใช้สีเพียงอย่างเดียว
- **ฟอร์มที่ส่งไป action:** ฟอร์มที่มีช่องให้กรอกต้องใช้ `submitPreservingInput` หรือฟอร์มกลางที่ใช้อยู่แล้ว (`ConfirmableActionForm`, `NetworkMutationForm`) และล้างค่าเมื่อสำเร็จเท่านั้น
- **การบันทึกที่ถูกปฏิเสธ:** บอกทุกช่องที่ผิดเป็นภาษาไทยใต้ช่องนั้น (`useFieldErrors` ใน `src/components/ui/form-field-errors.tsx`: สี `danger`, `aria-invalid`, `aria-describedby`) โฟกัสช่องแรกตามลำดับบนจอ เก็บทุกค่าที่กรอก และล้างข้อความเมื่อแก้ช่องนั้น ไม่ใช้ข้อความของเบราว์เซอร์. กฎที่ไม่ใช่ของช่องใดช่องหนึ่ง และช่องที่ไม่ได้แสดงบนจอ แสดงใน `Alert` สรุป. ฟอร์มที่มีขั้นตรวจทานตรวจก่อนเปิดขั้นนั้น และปิดขั้นนั้นเมื่อ server ปฏิเสธช่อง. คำขอที่ฟอร์มส่งผิดรูปแบบเป็นความผิดของระบบ ห้ามแสดงว่าเป็นความผิดของผู้กรอก. ข้อความมาจาก schema ที่เดียว และ server เป็นผู้ตัดสิน
- **ปุ่มส่งฟอร์ม:** ไม่ปิดปุ่มเพราะกรอกไม่ครบหรือกรอกผิด ให้กดได้แล้วบอกเหตุผลที่ช่อง. ปิดปุ่มได้เฉพาะระหว่างส่ง เมื่อยังไม่ทราบผลการบันทึก และเมื่อยังไม่มีการแก้ไขในฟอร์มแก้ไขข้อมูล

### Toast

Toast เป็น feedback ชั่วคราวสำหรับสรุปผลของ operation ที่ยืนยันแล้ว และใช้คู่กับ Alert เพื่อให้ Alert คงรายละเอียด validation, conflict และ recovery ไว้ในหน้า ใช้ข้อความภาษาไทยสั้น ๆ กับ semantic status icon/token; ห้ามใส่ข้อมูลส่วนบุคคลหรือรายละเอียดทางคลินิกใน Toast และผลที่ยังไม่ยืนยันห้ามแสดง success/error toast

### Dialog

- **ModalDialog:** native `<dialog>` + `showModal()`; ปิดได้ด้วยปุ่ม × , Esc และปุ่มย้อนกลับของ Android (native `cancel`) ผ่าน `onRequestClose` เท่านั้น และปิดไม่ได้ระหว่างที่ `dismissible` เป็น false. ขนาด `default` (กลางจอ ≤64rem), `compact` (กลางจอ ≤32rem; `ConfirmDialog` และ credential hand-off) และ `fullscreen` (เต็มจอต่ำกว่า `sm`)
- **ขนาด compact แสดงเป็น bottom sheet ต่ำกว่า sm (MOB-KIT, 2026-11-30):** ต่ำกว่า 640px dialog ขนาด `compact` ชิดขอบล่าง กว้างเต็มจอ ไม่มีขอบซ้าย/ขวา/ล่าง มุมบนโค้ง 16px (`dialog`) มุมล่างเป็น 0 สูงไม่เกิน `min(85dvh, 100dvh − safe area บน − 1rem)` และเลื่อนเนื้อหาภายใน body เดิม; footer (หรือ body เมื่อไม่มี footer) บวก safe area ล่างใน padding และ header เว้น safe area ซ้าย/ขวา มีขีดจับ (grabber) 40×4px สี `line` เพื่อบอกรูปแบบเท่านั้น (`aria-hidden`, ลากปิดไม่ได้) และเลื่อนขึ้นจากขอบล่าง 200ms เมื่อเปิด (ไม่มีเมื่อขอลดการเคลื่อนไหว ไม่มี animation ตอนปิด) ขณะเปิดอยู่ sheet อยู่เหนือแป้นพิมพ์บนจอด้วย `--sheet-keyboard-inset` จาก `visualViewport` (`useVisualViewportInset`) การปิดเหมือนเดิมทุกอย่าง: **ไม่ปิดเมื่อแตะพื้นที่มืดด้านหลัง** เพื่อไม่ให้ข้อมูลที่กรอกหาย ตั้งแต่ `sm` ขึ้นไปเหมือนเดิมทุก pixel. ใช้ `compact` กับงานสั้น (ยืนยัน, เหตุผลหนึ่งช่อง, ตัวเลือกไม่กี่ข้อ); ฟอร์มที่มีมากกว่าราว 4 ช่อง หรือ QR พร้อมฟอร์ม ใช้ `fullscreen`
- **การเลือก surface:** แก้ไขสั้น ๆ ไม่กี่ช่องใช้ edit dialog; ตัดสินใจเรื่องเดียวใช้ `ConfirmDialog` ที่ระบุรายการ ผลกระทบ และบอกว่าย้อนกลับได้หรือไม่; สรุปก่อนบันทึกใช้ review dialog. งานหลายขั้นตอนหรือแบบคลินิกยาวอยู่บนหน้าของตัวเอง. งานเฉพาะจุดที่เสี่ยงต่ำคง inline. `<details>` ใช้กับเนื้อหาประกอบ ไม่ใช้แทนการยืนยัน และไม่เปิด dialog ซ้อน dialog
- **เตือนแล้วให้ยืนยัน:** ใช้เมื่อค่าที่กรอกบันทึกได้แต่น่าจะผิด (วันที่ให้บริการ, นัดซ้อน) ไม่ใช้แทนการปฏิเสธ. server เป็นผู้ตัดสินและตอบ `NEEDS_CONFIRMATION` ก่อนเขียนข้อมูล; ฟอร์มบนหน้าใช้ `SaveWarningDialog` (“กลับไปแก้ไข” เก็บทุกค่าและโฟกัสช่องวันที่หรือเวลา), ฟอร์มที่มี dialog อยู่แล้วแสดง `SaveWarningList` ใน dialog เดิม. ไม่ใช่ข้อผิดพลาด จึงไม่มี alert สีแดงและไม่ refresh; ค่าที่เปลี่ยนต้องถูกตรวจใหม่
- **โฟกัส:** เปิดแล้วโฟกัสที่หัวเรื่อง ยกเว้น `ConfirmDialog` เริ่มที่ปุ่มยกเลิก; การเปลี่ยนขั้นตอนย้ายโฟกัสไปหัวเรื่องเฉพาะเมื่อตั้ง `focusOnStepChange`; ปิดแล้วคืนไปปุ่มที่เปิด หรือ `returnFocusTarget` จุดเดียวเมื่อปุ่มนั้นหายไป. ใช้ semantics และการกักโฟกัสของ native `<dialog>` ไม่เพิ่ม focus trap, `role="dialog"` หรือ `aria-modal`
- **ฟอร์มและ draft:** มี form เดียว คง validation และ submitter เดิม. ปิด edit dialog แล้วเก็บค่าที่แก้ไว้ในหน่วยความจำของ component (`useDialogFormDraft`) และล้างเมื่อรายการหรือ version เปลี่ยน บันทึกสำเร็จ หรือสิทธิ์ถูกยกเลิก ไม่ใช้ localStorage หรือ sessionStorage. ย้อนกลับจากขั้นตรวจทานต้องไม่ล้างค่า
- **ระหว่างบันทึกและผลที่ยังไม่รู้:** ปิดไม่ได้ระหว่าง pending; ปิดเองเมื่อยืนยันว่าสำเร็จแล้วเท่านั้น. ผลที่ยืนยันไม่ได้คง dialog ไว้พร้อม `UnknownOutcomeAlert` ห้ามส่งซ้ำเองหรือแสดงว่าสำเร็จ. ให้ยืนยันซ้ำได้เฉพาะเมื่อเจ้าของงานเปลี่ยน `recoveryKey` หลังความล้มเหลวที่ยืนยันแล้ว การที่ pending จบลงอย่างเดียวไม่ใช่สัญญาณให้ลองใหม่

### Pagination

- `PageNumberPagination` (`src/components/ui/page-number-pagination.tsx`) ใช้เฉพาะรายการที่ server นับจำนวนและเปิดหน้าใดก็ได้. ลิงก์แต่ละหน้าต้องคงโรงพยาบาล คำค้น และตัวกรอง; มีหน้าเดียวไม่แสดง. ไฟล์นี้ไม่มี `use client` และห้ามส่ง `getPageTarget` ข้ามขอบ Server/Client Component
- รายการที่ใช้ cursor แสดงเฉพาะก่อนหน้า/ถัดไปหรือดูเพิ่ม ห้ามจำลองเลขหน้า ห้ามโหลดทั้งรายการมาตัดในเบราว์เซอร์

### บันทึกสุขภาพส่วนตัว

- แถวประวัติอาหารและกิจกรรมแยกปุ่ม “แก้ไข” และ “ลบ”; ฟอร์มบันทึกใหม่อยู่บนหน้า และ draft ไม่หายระหว่างแก้รายการอื่น
- การบันทึกใหม่ที่ยังไม่รู้ผลต้องล็อกช่องกรอก ส่งซ้ำด้วยข้อมูลและ nonce เดิมเท่านั้น และกันการเปลี่ยนวันหรือเริ่มรายการใหม่. การโหลดรายการได้ไม่พิสูจน์ว่าบันทึกไม่สำเร็จ
- สถานะการอ่านกับการบันทึกแยกกัน อ่านไม่สำเร็จให้ซ่อนยอดรวมของวัน ไม่แสดงยอดเก่า และไม่ลบข้อความผลการบันทึก
- จำนวนคือจำนวนรายการที่บันทึก และรวมเวลาเฉพาะรายการที่กรอกเวลา. ไม่มีบันทึกไม่เท่ากับศูนย์และไม่ใช่หลักฐานว่าไม่ได้ทำ
- วันที่บันทึกไม่เกินวันนี้ตามเวลา Bangkok ซึ่งคำนวณใหม่เมื่อข้ามเที่ยงคืนและเมื่อกลับมาที่หน้า โดยไม่แก้วันที่ที่เลือกไว้
- แถบเลือกระยะเวลาของเป้าหมายน้ำหนักเปลี่ยนวันที่เมื่อกด “ใช้ระยะเวลานี้” เท่านั้น

### Navigation

- **Task sections (UI-4, จัดกลุ่มใหม่ 2026-12-26):** navigation จัดตามงาน ไม่ใช่ตาม data module ลำดับคงที่ทุก role อยู่ใน `NAVIGATION_SECTION_ORDER` (`src/components/app-shell/navigation-sections.ts`) ซึ่งเป็นที่เดียวที่กำหนดลำดับและชื่อ section. พื้นที่ส่วนตัว: `primary` และ `top-menu` (“เมนูด่วน”) ตามเมนูของลูกค้า → `services-knowledge` (“บริการและความรู้”). พื้นที่งาน: `home` → `care` (“ดูแลผู้ป่วย” รวมคำขอรับบริการ มอบหมาย อสม. และนำเข้าผู้ป่วย) → `review-queue` (“คำขอรอตรวจ” เฉพาะ ADMIN) → `reports-info` (“รายงานและข่าวสาร” เมื่อมีรายงานโรงพยาบาล ไม่เช่นนั้น “ข่าวสารและติดต่อ”) → `administration` (“บริหารโรงพยาบาล”) → `governance` (“กำกับดูแล”). ทั้งสองพื้นที่จบด้วย `account` (“บัญชีและช่วยเหลือ”). Section ว่างไม่แสดง; code อ้าง section ด้วย `id` เท่านั้น ห้ามเทียบชื่อภาษาไทย. แต่ละ section มีไม่เกิน 6 เมนู ไม่นับ action; ยกเว้น care ของบัญชี HOSPITAL+OSM ผสมที่คงรายการ OSM เดิมร่วมกับงาน Hospital ตาม Product Owner decision (NAV-FIX, 2026-10-24). Desktop sidebar และหน้า `/app/more` ใช้ projection และลำดับเดียวกัน; Work Home ใช้ปลายทางจาก projection เดียวกัน โดยจัดลำดับทางลัดตามกฎ Home ด้านล่าง
- **Action (`kind: "action"`):** ใช้เฉพาะรายการที่สร้างสิ่งใหม่ (ปัจจุบันคือ “นัดหมายใหม่”) ไม่ใช้กับรายการที่เปิดหน้า. Sidebar แสดงเป็นปุ่มขอบ `white/40` สูง 44px เหนือบริเวณเลื่อน จึงเห็นเสมอ และไม่นับเป็นเมนูปัจจุบัน; Work Home และ `/app/more` แสดงเป็นลิงก์ปกติ
- **Desktop:** sidebar สี navigation-background กว้าง 17rem เรียงจากบน: แถวแบรนด์, segmented control สลับพื้นที่ส่วนตัว/งาน (เฉพาะบัญชีที่มีสองพื้นที่ ไม่ใช่ section), ปุ่ม action, หน้าหลัก, กลุ่มหลัก, กลุ่มอื่น และเมนูบัญชี. กลุ่มหลักมีกลุ่มเดียว คือ `primary`, `care` หรือ `review-queue` ตัวแรกที่มองเห็น (`resolvePrimaryNavigationSection`) อยู่บนแผง `white/7` หัวข้อและไอคอนสี `brand-bright` ตัวอักษร 15px หนา. กลุ่มอื่นใช้ตัวอักษร 14px ปกติสี `white/80` ไอคอน `white/60` คั่นระหว่างกลุ่มด้วยเส้น `white/14`. หัวข้อทุกกลุ่ม 13px. รายการที่เปิดอยู่ใช้ navigation-active ตัวอักษร `brand-deep` หนา ทั้งสองขนาด; ชื่อเมนูทุกแถวเริ่มที่ระยะเดียวกันและขึ้นบรรทัดใหม่ได้ ห้ามตัด. ไอคอนผูกกับ href (`getMoreNavigationIcon`, ปลายทางที่ไม่รู้จักใช้ไอคอนกลาง)
- **เมนูบัญชี (desktop):** แถวชื่อและบทบาทด้านล่างเป็นปุ่มเดียวแบบ disclosure (`aria-expanded`, `aria-controls`, รายการลิงก์ปกติ ไม่ใช้ `role="menu"`) เปิดแผงสีขาวเหนือแถว หรือด้านขวาของ rail มีรายการของ section `account` แล้วตามด้วย “ออกจากระบบ”. ปิดเมื่อกด Escape (focus กลับที่ปุ่ม), กดนอกแผง, focus ออก และหลังเปลี่ยนหน้า; ระหว่างออกจากระบบแผงเปิดค้าง และข้อผิดพลาดแสดงเป็นข้อความในแผง. ปุ่มแสดงสถานะปัจจุบันเมื่อหน้าอยู่ใน section นี้. Sidebar ยกชั้นขึ้นเฉพาะขณะแผงเปิด และอยู่ใต้ dialog เสมอ
- **จำนวนและจุดงานค้าง:** sidebar แสดงจำนวนใน pill (`brand-bright`; บนรายการที่เปิดอยู่ใช้ `brand`) เกิน 99 แสดง “99+”. แท็บล่าง, `/app/more` และที่อื่นใช้จุด `ActionRequiredDot`. ทั้งสองแบบมีข้อความเต็มจาก `pendingActionLabel` สำหรับ screen reader; ศูนย์หรือ UNAVAILABLE ไม่แสดงอะไร
- **Desktop height budget (UI-4.1, ปรับ 2026-12-26):** sidebar สูง `100svh` มี brand row 72px, workspace switch เฉพาะบัญชีที่มีสองพื้นที่, navigation เป็นบริเวณเลื่อนเพียงแห่งเดียว (`min-h-0`, `overflow-y-auto`) และเมนูบัญชีปักด้านล่าง. แถวในหน้าหลักและกลุ่มหลักสูงอย่างน้อย 44px; แถวในกลุ่มอื่นสูงอย่างน้อย 36px และ workspace switch สูงอย่างน้อย 36px เป็นข้อยกเว้นด้าน density เฉพาะ desktop; mobile คง touch target อย่างน้อย 44px. Scrollbar บางใช้สี navigation และกัน gutter ไว้คงที่; focus และ tooltip ต้องยังเข้าถึงได้เมื่อเลื่อน
- **Icon rail (sidebar ย่อ 4.5rem):** ลำดับ กลุ่ม แผง และเส้นคั่นเหมือนตอนขยาย ปุ่ม action เป็นไอคอนบวก 44px. ทุกรายการยังแสดงเป็นไอคอนที่กดและ tab ถึงได้ มี `aria-label` เท่าชื่อรายการ (รวมงานค้าง) และ tooltip ที่ไม่รับ focus (`aria-hidden`, `pointer-events-none`, จัดตำแหน่งแบบ fixed จึงไม่ถูก scroll ตัด) ซ่อนเมื่อ blur, เลื่อน หรือกด Escape; จำนวนงานค้างอยู่มุมขวาบนของไอคอนโดยไอคอนยังอยู่กึ่งกลาง; heading ของ section ซ่อนด้วย `sr-only`; ห้ามใช้ `inert` หรือซ่อนเมนูทั้งชุด; ค่าย่อ/ขยายยังจำใน browser storage เดิม
- **Sidebar preference (UI-4.1):** อ่านค่า `demi:desktop-sidebar` ก่อน paint แล้วใช้ `data-desktop-sidebar` บน `<html>` กำหนดความกว้างร่วมกันทั้ง shell และ skeleton; ถ้าอ่าน storage ไม่ได้ใช้สถานะขยาย การย่อ/ขยายและ storage event อัปเดตค่าเดียวกัน; เปิด width transition หลัง mount และเคารพ reduced motion
- **Header (UI-4.1, ปรับโดย MOB-SHELL/ADR-0036):** ต่ำกว่า `lg` หน้าแบ่งเป็นสามแบบ (`resolveMobileScreenKind`): root (หน้าแรก, “เพิ่มเติม” และปลายทางของแท็บล่าง) แสดง sticky surface header สูง 56px (`app-mobile-bar`) พร้อมแบรนด์และ workspace ปัจจุบัน; stack (หน้าย่อยในแท็บ) แสดงแถบบน sticky 56px มีปุ่ม “ย้อนกลับ” 44px และชื่อหน้าที่ปรากฏเมื่อหัวข้อหน้าเลื่อนพ้นแถบ; flow (`…/new`, `…/edit` และรายการ `MOBILE_FLOW_ROUTE_PATTERNS`) แสดงแถบบนมีปุ่ม “ปิด” และชื่อหน้าเสมอ. ตั้งแต่ `lg` ซ่อน content header และแถบบน โดยแสดงแบรนด์และ identity ใน sidebar แทน การสลับ workspace บน mobile เข้าถึงได้จาก “เพิ่มเติม”
- **Mobile (2026-10-20, ปรับโดย MOB-SHELL):** bottom tabs ชุดเดียวสำหรับทุก role แสดงปลายทางหลักไม่เกินสี่รายการกับ “เพิ่มเติม” บนหน้า root และ stack; หน้า flow ไม่มีแท็บล่างและเนื้อหาเว้นเฉพาะ safe area. ปุ่ม Up ไปยัง breadcrumb สุดท้ายที่มีปลายทาง (ไม่มีก็ไปแท็บของหน้านั้น, flow ที่ไม่มีทั้งสองไปหน้าแรกของ workspace) และย้อน history เฉพาะเมื่อมาถึงหน้านี้ด้วยการกดลิงก์จากหน้านั้นเอง จึงไม่ออกนอกแอป หน้าที่ส่ง `back` ให้ `PageHeader` ใช้ปุ่มกลับตามข้อ “ปุ่มกลับ” แทน breadcrumb ปุ่มย้อนกลับของเครื่องยังเป็น history ของเบราว์เซอร์; “เพิ่มเติม” เป็นลิงก์ไปหน้า `/app/more` ที่แสดง server-projected navigation ชุดเดียวกับ desktop โดยไม่เปิด sidebar หรือ dialog; logout อยู่ด้านล่างของหน้า More
- **ปุ่มกลับ (2026-12-30, ADR-0036):** หน้าผู้ป่วย ข้อมูลสำหรับโรงพยาบาล การจัดบริการรายครั้ง รายละเอียดและรายงานโปรแกรม หน้าครั้งบริการ ข้อมูลตั้งต้น และรายละเอียดนัดหมาย แผนสุขภาพ การติดตามผล และการประเมิน ส่ง `back` ให้ `PageHeader` เพื่อกลับไปหน้าที่ผู้ใช้เปิดเข้ามา พร้อมตัวกรองและเลขหน้าเดิม ถ้าไม่รู้ว่ามาจากหน้าไหนให้ไปหน้าผู้ป่วย และจากหน้าผู้ป่วยไปรายชื่อผู้ป่วย; รายละเอียดของบันทึกไปหน้าประวัติ รายงานไปหน้าโปรแกรม และผู้ที่เห็นเฉพาะนัดหมายไปรายการนัดหมาย. ฝั่งผู้ป่วยและครอบครัวใช้กฎเดียวกันกับการรับบริการรายครั้ง โปรแกรม ประวัติการรับบริการ นัดหมายของโรงพยาบาลเดียว และรายละเอียดแผนสุขภาพ การติดตาม และนัดหมาย (รวมนัดหมายที่ผู้ดูแลเปิด) ถ้าไม่รู้ว่ามาจากหน้าไหนให้ไป “บริการ” ของโรงพยาบาลเดิม โปรแกรมไปประวัติการรับบริการ และนัดหมายไป “นัดหมาย”; หน้าที่แท็บล่างเปิดไม่มีปุ่มกลับ และหน้าของเจ้าหน้าที่กับหน้าของผู้ป่วยไม่เป็นต้นทางของกัน. ต่ำกว่า `lg` คือปุ่ม “ย้อนกลับ” หรือ “ปิด” เดิมบนแถบบน; ตั้งแต่ `lg` เป็นลิงก์ “‹ กลับไป…” หน้า breadcrumb และตัด breadcrumb ที่ไปหน้าเดียวกันออก; หน้าที่ไม่ส่ง `back` ตั้งแต่ `lg` ใช้ breadcrumb สุดท้ายที่มีปลายทางเป็นปุ่มกลับ: ถ้าเปิดมาจากลิงก์ในรายการนั้นจะย้อนกลับไปพร้อมตัวกรองและเลขหน้าเดิม ถ้าเปิดตรง โหลดหน้าใหม่ หรือเปลี่ยนแท็บในหน้า จะเปิดรายการแบบไม่มีตัวกรอง; breadcrumb อื่นเป็นลิงก์ธรรมดา. ท้ายหน้าใช้ `BackButton` (Secondary) ซึ่งมีปลายทางเดียวกัน หน้าละหนึ่งปุ่ม และไม่ใส่ซ้ำใน actions ของส่วนหัว. ลิงก์อื่นข้างปุ่มกลับใช้ `OtherPageLink` บอกสิ่งที่เปิด เช่น “ดูประวัติแผนสุขภาพ” “ไปครั้งที่ 1” ไม่ขึ้นต้นด้วย “กลับ” และไม่แสดงเมื่อปลายทางตรงกับปุ่มกลับ. ชื่อปุ่มบอกปลายทางจริงจาก `back-target.ts` ที่เดียว เช่น “กลับไปรายการจัดบริการ”. ปุ่มที่เปิดหน้าใดใช้ชื่อจริงของหน้านั้น ไม่ใช้คำว่า “ภาพรวมบริการ”. ยกเลิกและปิดในฟอร์มไปหน้าเดียวกันเสมอ คือหน้าที่เปิดฟอร์มนั้น: ขั้นตอนเดิมของครั้งบริการ นัดหมายที่กำลังเลื่อนหรือติดตามผล หรือรายการนัดหมายเมื่อสร้างนัดจากหน้านั้น
- **หัวหน้าภายในแอป (HEADER-A):** หัวหน้าใน app shell ใช้แผงเขียวอ่อน `header-surface` ขอบ `header-border` และมุมโค้ง 16px มีวงกลมตกแต่งจาง ๆ สองวงที่มุมขวาบน และภาพหรือไอคอนแบบเส้นของโมดูลอยู่บน tile สีขาวยกขึ้น (`shadow-raised`) ข้างชื่อหน้า (HEADER-H1) ใช้ `HomeHero` เฉพาะ `/app` และ `/app/personal` หน้าเนื้อหาอื่นใช้ `PageHeader` โดย `actions` เป็นแถวแนวนอนแถวเดียว (ขึ้นบรรทัดใหม่ได้) ห้ามเรียงซ้อนแนวตั้ง เพราะคอลัมน์ actions ชิดล่างกับชื่อหน้า ตัวสลับขอบเขตหรือมุมมองของทั้งหน้าอยู่ใต้แผงหัวหน้าทันที ห้ามอยู่เหนือแผง เพราะบนมือถือ `MobileTopBar` ต้องเป็นส่วนแรกของหน้าเสมอ จอเล็กกว่า `lg` ไม่แสดง breadcrumb ในแผงหัวหน้า การย้อนกลับอยู่ในแถบบนของหน้า stack/flow (ADR-0036) ตั้งแต่ `lg` แสดงเส้นทางเต็ม พื้นทึบ `brand-deep` ใช้กับ desktop navigation และ dialog backdrop
- **หน้าฟอร์มสาธารณะ (`PublicFormShell`, แบบ A 2026-12-26):** `/login`, `/register`, `/activate/patient`, `/activate/workforce`, `/hospital/onboarding`, `/recover`, `/recover/line`, `/app/family/invitations` และ `/line/account/recover` ใช้โครงเดียวกัน ตั้งแต่ `lg` ด้านซ้ายเป็นแผง `header-surface` สูงอย่างน้อย `100svh` และ sticky มี “DEMI”, ภาพ 80px บน tile 112px (`shadow-raised`), ชื่องาน, ขั้นตอนหรือคำอธิบายหนึ่งบรรทัด และลิงก์เอกสาร ด้านขวาพื้น `surface` ฟอร์มกว้างไม่เกิน 25rem (หน้าโรงพยาบาล 35rem) จอเล็กกว่า `lg` ไม่มีแผงใหญ่ มีหัวหน้าเตี้ย: `/login` แสดง tile 64px กับ “DEMI” หน้าอื่นแสดง tile 44px กับชื่องานในแถวเดียว แล้วตามด้วยฟอร์มทันที
  - **ขั้นตอน:** รายการบน desktop และ “ขั้นตอนที่ n จาก m” บนมือถือมาจาก array เดียวกัน แสดงเฉพาะเมื่อรู้ขั้นตอนจริง ลิงก์ที่กำลังตรวจหรือใช้ไม่ได้ ผลที่ยังไม่ยืนยัน และการตั้งรหัสผ่านใหม่ไม่แสดงขั้นตอน หน้าโรงพยาบาลไม่แสดงตัวนับบนมือถือ เพราะผู้สมัครมีงานเดียว
  - **หัวข้อ:** ทุกสถานะมี `<h1>` เดียวในส่วนฟอร์ม (`PublicFormTitle`) ชื่อในแผงเป็น `<p>` ผลที่แทนฟอร์มใช้ `PublicFormStatus` เมื่อขั้นตอนใน `/register` เปลี่ยน focus ไปที่หัวข้อใหม่
  - **ช่องกรอกและปุ่ม:** ใช้ `Input`, `PasswordInput` และ `Button` เท่านั้น `PublicFormSkeleton` ใช้ `PublicFormFrame` เดียวกับหน้าจริง
- **หน้าแจ้งข้อความนอก app shell (`NoticePage`):** `app/not-found.tsx`, `app/error.tsx` และ `app/global-error.tsx` แสดง “DEMI”, `<h1>` เดียว, หนึ่งบรรทัด และปุ่มสูง 48px กลางหน้า ใน app shell ใช้ `app/app/not-found.tsx` (`PageHeader` กับ `Alert`) เว้นแต่โฟลเดอร์มีไฟล์ของตัวเอง ข้อความต้องไม่บอกว่ารายการไม่มีอยู่หรือไม่มีสิทธิ์
- Active route ใช้ `aria-current="page"` กับเมนูไม่เกินหนึ่งรายการ: path ที่ยาวที่สุดชนะ แล้วรายการที่มี query เช่น `?tab=history` ชนะรายการ path เดียวกันที่ไม่มี query. หน้ารายละเอียดผู้ป่วยใช้กฎเดียวกับแท็บล่าง (`resolvePatientDetailDestination`), `/app/workforce` นับเป็น “ผู้ใช้และสิทธิ์” และ `/app/hospitals/contact` นับเป็น “ตั้งค่าโรงพยาบาล”; workspace switch ใช้ `aria-current="location"`; group visibility เป็น projection จาก ActorContext ไม่ใช่ security boundary
- **2026-10-25 (UX-01):** Hospital Administration แสดง “ผู้ใช้และสิทธิ์” เป็น directory หลัก และ “ตั้งค่าโรงพยาบาล” เป็นทางเข้ารวม Contact, Service Catalog และ Self-Registration ตามสิทธิ์ของแต่ละ domain; provisioning/import workforce ยังเข้าจากหน้า Users. Personal Account Settings (`/app/settings`) แยกจาก Hospital Settings. Navigation และ Work Home ไม่มี activation shortcut; activation ยังคงเป็น operation แยก เปิดจาก Patient Detail → จัดการผู้ป่วย พร้อม exact relationship context
- **2026-12-22 (ACCOUNT-DEVICES):** “ตั้งค่าบัญชีส่วนตัว” → “ความปลอดภัยของบัญชี” เรียงเป็น เปลี่ยนรหัสผ่าน, อุปกรณ์ที่เข้าสู่ระบบ, บัญชี LINE. หน้า `/app/settings/devices` เรียง อุปกรณ์นี้ (การ์ดเดียว ขอบ `brand-muted` ไอคอนบนพื้น `brand` ไม่มีปุ่มออกจากระบบ) → อุปกรณ์อื่น (รายการกรอบเดียวคั่นด้วยเส้น) → ออกจากระบบอุปกรณ์อื่นทั้งหมด. ปุ่มในแต่ละแถวเป็น Secondary เพื่อไม่ให้รายการยาวเป็นสีแดงทั้งหน้า; Danger ใช้กับปุ่มออกจากระบบทั้งหมดและปุ่มยืนยันใน `ConfirmDialog`. ผลของการออกจากระบบแสดงเป็น Alert ใต้หัวข้อ “อุปกรณ์อื่น” ไม่ใช้ Toast เพราะผู้ใช้ต้องอ่านและอาจต้องลองใหม่. เวลาใช้คำว่า “พบครั้งแรก” และ “พบการใช้งานล่าสุด” เท่านั้น ห้ามใช้ “เข้าสู่ระบบเมื่อ” หรือ “ออนไลน์”. กล่องยืนยันแสดงเวลาทั้งสองค่า; รายการที่แสดงผลเหมือนกันทุกช่องต่อท้ายชื่อด้วย “(รายการที่ N)”. เมื่อไม่มีอุปกรณ์อื่นในรายการ ส่วนออกจากระบบทั้งหมดใช้หัวข้อและคำอธิบายที่บอกว่าสั่งได้แม้อุปกรณ์ไม่ปรากฏ ยกเว้นเมื่อมีคำเตือน “ออกจากระบบยังไม่ครบทุกขั้นตอน” ซึ่งอธิบายไว้แล้ว

### Content Width and Responsive Layout

- Header และ Main ใช้ gutters เดียวกัน: 16px บน mobile, 24px ตั้งแต่ `sm`, 32px ตั้งแต่ `lg`.
- Main เป็น named `workspace` container; grid ของ directory, Workforce, Patient Detail และ reporting ใช้พื้นที่จริงหลังหัก Sidebar แทน viewport เพียงอย่างเดียว.
- `content-workspace` ใช้เต็มพื้นที่จนถึง 90rem และจัดกึ่งกลางสำหรับ Work Home, directories, Workforce และ reporting.
- `content-detail` จำกัด 72rem และจัดกึ่งกลางสำหรับ Patient Detail; บริบทและงานดูแลอยู่สองคอลัมน์เมื่อ container กว้างอย่างน้อย 64rem ส่วนประวัติใช้เต็มแถว. ลำดับ DOM และ mobile ยังคงบริบท → งานดูแล → ประวัติ.
- Reading forms, Contact, Content, Personal และรายละเอียดการบันทึกยังรักษา local max-width เดิม; prose ใช้ `type-readable` 68ch. ไม่ใช้ global override เพื่อยืดทุกหน้า.
- **StickyActionBar (MOB-KIT, 2026-11-30):** ใช้ `StickyActionBar` (`src/components/ui/sticky-action-bar.tsx`) เมื่อฟอร์มยาวหรือรายการที่เลือกบนหน้า flow/stack ทำให้ปุ่มหลักหลุดจากจอ ต่ำกว่า `lg` แถบลอย 0.5rem เหนือแท็บล่าง (stack) หรือเหนือ safe area (flow) ตาม `--app-mobile-bottom-navigation-content-inset` มีสรุปสั้นทางซ้ายได้ (เช่น “เลือกแล้ว 3 คน”) และปุ่มอยู่ขวา; เมื่อไม่มีสรุป ปุ่มเต็มความกว้าง ปุ่มหลักอยู่ท้าย และทุกปุ่มสูงอย่างน้อย 44px ตั้งแต่ `lg` แถบไม่มีตำแหน่ง พื้น หรือระยะของตัวเอง ผู้ใช้กำหนด layout ผ่าน `className`. ต้องวางเป็นลูกหลานตัวท้ายของ element ที่ต้องการให้ติดตลอดความสูง (เช่น `<form>`; ใช้ `contents lg:block` กับ wrapper ที่คั่นอยู่) ขณะมีแถบ หน้าเพิ่ม `scroll-padding-bottom` เพื่อไม่ให้ช่องที่โฟกัสถูกแถบบัง (WCAG 2.4.11). ติดอยู่ได้ทีละหนึ่งแถบ: หนึ่งแถบต่อหน้า หรือหนึ่งแถบต่อฟอร์มเมื่อหน้าแสดงฟอร์มซ้ำหลายชุด (แต่ละแถบถูกจำกัดอยู่ใน `<form>` ของตัวเอง) และไม่ใช้กับฟอร์มสั้นฟอร์มเดียว. `summary` ใช้กับสถานะสั้นที่ตัดท้ายได้เท่านั้น (เช่น “เลือกแล้ว 3 คน”); ข้อความที่มีวันเวลาหรือยาวกว่าหนึ่งบรรทัดให้วางเป็นแถวแรกของ actions แทน
- **2026-10-20:** `/app/more` เป็นหน้าเมนูปกติทั้งบน mobile และ desktop; ลิงก์ในหน้านำทางด้วย browser history และคง workspace ที่เลือกไว้ Bottom tabs และ Main เว้นพื้นที่ผ่าน shell token เดียวที่รวม safe-area inset; Skeleton ของ More ใช้ gutters และ width policy ของหน้า.
- **2026-10-20:** Patient Personal Home ใช้ hero, ตัวเลือกโรงพยาบาล, shortcut grid 4 คอลัมน์บน mobile และข่าวสาร/สื่อความรู้แยกตามโรงพยาบาล.
- **2026-11-30 (MOB-M4A):** Patient Personal Home มี `ListSection` “สิ่งที่ต้องทำวันนี้” ต่อจาก hero แทนการ์ด “บริการครั้งปัจจุบัน” แถวเรียงคงที่และแสดงเฉพาะเมื่อเข้าเงื่อนไข: (1) “รับทราบนัดหมาย {วันที่สั้น}” · “ยังไม่ได้รับทราบ” (warning) เมื่อนัดถัดไปของโรงพยาบาลที่เลือกยังไม่ได้รับทราบสำหรับเวอร์ชันปัจจุบันและไม่มีคำขอยกเลิกรอพิจารณา ไปหน้ารายละเอียดนัด; (2) บริการของโรงพยาบาลที่เลือก — มีรายการที่บันทึกเองได้: “บันทึกรายการของครั้งที่ n” · “เหลือ k รายการที่บันทึกเองได้” (brand) ไม่มี: “บริการครั้งที่ n · ชื่อครั้ง” · ขั้นตอน (neutral) ทั้งสองไปหน้าความคืบหน้าของตัวเอง; (3) “ยามื้อถัดไป HH:MM” · “n รายการ” (info) เวลาถัดไปของวันนี้ตามเวลากรุงเทพฯ ไม่ข้ามเที่ยงคืน ไปหน้ายา. ไม่มีแถวใดเข้าเงื่อนไขและทุกแหล่งโหลดได้ ซ่อนทั้ง section (ไม่มีข้อความแทนค่าว่าง ตาม COPY-DISTILL); แหล่งใดโหลดไม่ได้ แสดงบรรทัดจาง “บางรายการยังโหลดไม่ได้” หนึ่งบรรทัดใน section และแถวที่โหลดได้ยังอยู่. ข้อมูลบริการตามโรงพยาบาลที่เลือก (`?hospital=`) เหมือน hero; ใช้ program แรกของทุกโรงพยาบาลเฉพาะเมื่อไม่มีโรงพยาบาลที่เลือก. ลำดับหลัง section คงเดิม: shortcut grid → ข่าวสาร/สื่อความรู้ → ติดต่อ
- **2026-12-03:** เจ้าของผลิตภัณฑ์ให้ถอดทั้งแถว “บันทึกรายการของครั้งที่ n” และแถวทางลัด “บริการครั้งที่ n · …” ออกจาก “สิ่งที่ต้องทำวันนี้” เพราะรายการที่ผู้ป่วยบันทึกเองขึ้นกับข้อมูลที่โรงพยาบาลและ อสม. บันทึก ส่วนนี้จึงมีเพียงสองแถวตามลำดับเมื่อเข้าเงื่อนไข ได้แก่ “รับทราบนัดหมาย” และ “ยามื้อถัดไป” พร้อมข้อความ “บางรายการยังโหลดไม่ได้” เมื่อข้อมูลนัดหรือยาโหลดไม่สำเร็จ
- **2026-10-20 (UI-3):** Work Home (`/app`) ใช้ hero และ chip เลือกโรงพยาบาล (`?hospitalId=`, จัดกลุ่มตามเครือข่าย). Hero เป็นลิงก์งานหลักไม่มีตัวเลข ดูลำดับตาม NAV-FIX. เมนูมาจาก server projection ตามสิทธิ์ทุกบทบาท. ต่ำกว่า `lg` ใช้ปุ่มไอคอนไม่มีการ์ด สูงสุด 8 ช่อง ช่องเกินใช้ “ทั้งหมด” ไป `/app/more`. ตั้งแต่ `lg` วาง “รอคุณดำเนินการ” ก่อน “เครื่องมือที่ใช้บ่อย” ซึ่งแสดงลิงก์ครบตามหมวด sidebar และแบ่งเป็นสองคอลัมน์เมื่อ `home-main` กว้างอย่างน้อย 42rem. “ข่าวสารทีมงาน” อยู่คอลัมน์ขวาเมื่อ `workspace` กว้างอย่างน้อย 56rem และอยู่ถัดจากเนื้อหาคอลัมน์ซ้ายเมื่อพื้นที่แคบกว่า. งานข้ามโรงพยาบาลอยู่ในส่วน “งานจากทุกโรงพยาบาล”.
- **2026-10-20 (UI-3.1):** ช่อง อสม. ใน grid ของ Work Home แสดงเฉพาะโรงพยาบาลที่บัญชีเป็น อสม. อยู่ และส่ง `hospitalId` ไปกรองรายชื่อผู้ป่วยที่รับผิดชอบ (bottom tab ยังไม่กรอง). ส่วนเนื้อหาที่โหลดไม่สำเร็จแสดง Alert พร้อมลิงก์ "ลองอีกครั้ง" เฉพาะส่วนนั้น ส่วนอื่นของหน้ายังแสดงตามปกติ.
- **2026-10-20 (UI-4):** navigation จัดตาม task section ลำดับคงที่ (ดู Navigation). `WORK_HOME_TILE_ORDER` ถูกแทนด้วยลำดับของ Work navigation (`projectWorkNavigationOrder`) เพื่อให้ sidebar และ `/app/more` เรียงตรงกัน; ลำดับ grid ของ Work Home ปรับตามกฎ NAV-FIX ด้านล่าง; การสลับพื้นที่เป็น segmented control; sidebar ย่อเป็น icon rail แทนการซ่อนเมนู; “เปลี่ยนรหัสผ่าน” ย้ายจากเมนูไปหน้าตั้งค่า.

- **2026-10-20 (UI-4.1):** Home ทั้งส่วนตัวและงานลดความสูง hero บน desktop โดยวางชื่อหน้าและบริบทโรงพยาบาลในแถวเดียวกันเมื่อพื้นที่พอ และวางข้อมูลนัด/งานหลักแนวนอน. Shortcut บน mobile ยังคง 4 คอลัมน์. Personal Home ตั้งแต่ `lg` ใช้ card แนวนอนแบบ auto-fill กว้างขั้นต่ำ 15rem พร้อมคำอธิบายเมื่อมี และข่าวสาร/สื่อความรู้แบ่งสองคอลัมน์เมื่อ `workspace` container กว้างอย่างน้อย 64rem. Anchor scroll และ Toast ใช้ `--app-sticky-top` ร่วมกัน (72px บน mobile/tablet, 0 บน desktop; ตั้งแต่ MOB-SHELL เป็น 56px)
- **2026-11-18 (HEADER-A):** ใช้หัวหน้าแผงเขียวอ่อนตามแบบ A ที่ลูกค้าเลือกและให้ skeleton ใช้พื้นผิวเดียวกัน โรงพยาบาลเดียวแสดงชื่อเป็นบรรทัดรองใต้ชื่อหน้าพร้อมไอคอนแบบเส้น หลายโรงพยาบาลใช้แถวสลับโรงพยาบาล (ทั้งสองแบบแทน pill เดิม ดู HOSPITAL-SUBTITLE-A) และเมื่อไม่มีโรงพยาบาลแสดงข้อความเดิม
- **2026-10-24 (STAFF-NAV):** Work Home ใช้ลิงก์ดูแลผู้ป่วย ข่าวสาร ข้อมูลติดต่อ และ export ที่ได้จาก navigation projection เดียวกัน. ต่ำกว่า `lg` grid รองรับได้ 8 ช่องเพื่อแสดงทางลัดของ MEMBER ครบ. ตั้งแต่ `lg` แสดงลิงก์เครื่องมือครบตามหมวด sidebar โดยใช้คำอธิบายเต็ม. ลิงก์ export คงปลายทางเดิมซึ่งตรวจ scope ของทุกโรงพยาบาลบน server.

- **2026-10-24 (NAV-FIX):** staff เปิดคัดกรองและติดตามผ่านรายละเอียดผู้ป่วยและรอบโปรแกรมตามลำดับ. หมวด care รวม จัดบริการ และ นัดหมายใหม่ (เป็น action ตั้งแต่ 2026-12-26). Work Home จัดลำดับเฉพาะปลายทางที่ actor ได้รับอนุญาตแล้วตาม `projectWorkNavigationOrder`: นัดหมาย → รายชื่อผู้ป่วย → รายงานโรงพยาบาล → จัดการบุคลากร → เผยแพร่ข่าวสาร → จัดบริการ → นัดหมายใหม่ → ตั้งค่าโรงพยาบาล → รายการที่เหลือตาม navigation. ต่ำกว่า `lg` จำกัด 8 ช่อง (รายการเกินใช้ 7 ทางลัด + “ทั้งหมด”). ตั้งแต่ `lg` จัดรายการก่อนจำกัดจำนวนตาม `NAVIGATION_SECTION_ORDER` และใช้ลำดับ NAV-FIX ภายในแต่ละหมวด. Hero ของ Hospital ยังคงรายชื่อผู้ป่วยเมื่อมีสิทธิ์ตรง.
- **2026-11-18 (WORK-HOME-A):** Product Owner อนุมัติให้แสดงจำนวนคิวในรายการ “รอคุณดำเนินการ” บน Work Home ตั้งแต่ `lg` แทนข้อ “badge นับคิว (รอนิยาม)” ของ UI-D7 เฉพาะรายการนี้. ยอดรวมครอบคลุมทุกโรงพยาบาลที่บัญชีมีสิทธิ์. Hero ยังคงเป็นลิงก์งานหลัก. เมื่อ `READY` และไม่มีคิว แสดง “ไม่มีงานรอดำเนินการในตอนนี้”. เมื่อ `UNAVAILABLE` แสดง “ยังตรวจสอบงานที่รอดำเนินการไม่ได้ ลองโหลดหน้าใหม่อีกครั้ง”.
- **2026-11-18 (APPT-REQ-TYPE):** คำขอนัดหมายที่รอผู้ปฏิบัติงานโรงพยาบาลพิจารณาต้องระบุประเภทเสมอ (ขอเลื่อนนัด / ขอยกเลิกนัด) ทั้งใน “รอคุณดำเนินการ” (แถวละประเภท ลิงก์ `requestType`), จุดแจ้งเตือนของ sidebar, badge และจุดในรายการนัดหมาย และ Alert ด้านบนหน้ารายละเอียดนัดหมาย. “คำขอนัดหมายรอพิจารณา” ใช้เป็น fallback แบบรวมเมื่อไม่มีข้อมูลแยกประเภทเท่านั้น (`src/modules/appointments/domain/appointment-request-kinds.ts`)
- **2026-11-19 (PATIENT-APPT-DISTILL):** หน้านัดหมายของผู้ป่วยและผู้ดูแล (ครอบครัว) เรียงเป็น สรุปนัด → สิ่งที่ทำได้ → สถานะคำขอ: สรุปนัดใช้ `AppointmentSummary` (`app/app/appointment-summary.tsx`) ร่วมกัน รับค่าธรรมดาและแสดงเฉพาะช่องที่มีค่า ไม่มีข้อความแทนค่าว่าง ("ไม่ระบุ"/"ยังไม่ระบุ"/"ไม่มีข้อมูล"); รายการนัดเป็นลิงก์หนึ่งแถว (`AppointmentListRow`: วันเวลา · บริการ · สถานที่ · สถานะ) และแถวของผู้ป่วยมีชิปสถานะได้หนึ่งอันโดยมีเพียง "รอคุณรับทราบ" ที่เป็น warning; ไม่มีย่อหน้าอธิบายนโยบายและไม่มีข้อมูลเจ้าหน้าที่/audit (ผู้นัดหมาย, อสม. ขณะสร้างนัด, ช่องทางที่ส่งคำขอ, ประวัติคำขอย้อนหลัง) บนหน้าผู้ป่วยหรือผู้ดูแล; คำขอยกเลิกนัดต้องยืนยันใน `ConfirmDialog` ก่อนส่ง และประโยคเดียวที่คงไว้คือ "นัดยังไม่ถูกยกเลิกจนกว่าโรงพยาบาลอนุมัติ" ในกล่องยืนยันและข้อความสำเร็จ (`app/app/personal/appointments/patient-appointment-views.test.tsx`) ต่ำกว่า `lg` (MOB-M4A) แผง “สิ่งที่ทำได้” ไม่มีกรอบของตัวเอง หัวข้อยังแสดงและเป็นจุดคืน focus ส่วนปุ่มอยู่ใน `StickyActionBar` ที่ติดตลอดหน้ารายละเอียด: ยังไม่รับทราบ — “รับทราบนัดหมาย” เต็มแถวแรก “ขอเลื่อนนัด”/“ขอยกเลิกนัด” แบ่งแถวที่สองเท่ากัน; รับทราบแล้ว — สถานะ “รับทราบแล้ว · …” เป็นแถวแรกเต็มความกว้าง (ขึ้นบรรทัดใหม่ได้) ตามด้วยปุ่มคำขอ; ไม่มีปุ่มเหลือแสดงสถานะโดยไม่มีแถบ. ตั้งแต่ `lg` แผงเหมือนเดิม และลำดับใน DOM ยังเป็น สรุปนัด → สิ่งที่ทำได้ → สถานะคำขอ
- **2026-11-19 (COPY-DISTILL):** ข้อความบนหน้าผู้ใช้บอกเฉพาะสิ่งที่เกิดขึ้นหรือจะเกิดเมื่อกดปุ่ม R1 ไม่อธิบาย guarantee ของระบบ (ขอบเขตสิทธิ์, การกันบันทึกซ้ำ, "บันทึกเมื่อกดปุ่มเท่านั้น", กลไก consent, audit, การเก็บประวัติ) ให้หน้าจอแสดงผ่านสิ่งที่แสดงและกดได้; R2 ไม่มีคำเชิงเทคนิค (ไม่เขียน Asia/Bangkok — ใช้ "เวลาไทย" เฉพาะที่กำกวมจริง, ไม่เขียนกติกาความยาวเป็นประโยค — ใช้ `CharacterCount` (`src/components/ui/character-count.tsx`) คู่กับ maxLength, ไม่มี server/contract/สิทธิ์แบบเดิม-ใหม่/OSM — ใช้ "อสม."); R3 ประโยคผลที่ตามมาอยู่ใน ConfirmDialog ของ action นั้นที่เดียว; R4 PageHeader description ละได้ หรือหนึ่งบรรทัด (≤ 60 ตัวอักษรไทย) ที่เพิ่มข้อมูลจาก title และไม่ใช่ประโยคขอบเขต/สิทธิ์; R5 อ่านอย่างเดียวแสดงด้วยการไม่มีปุ่ม (staff network read ใช้ badge "ดูอย่างเดียว" หนึ่งอัน) ไม่ใช่ประโยคอธิบายสิทธิ์; R6 คงไว้: error, `UnknownOutcomeAlert` (ชนิด `review` รับ `onReview` เพื่อโหลดเฉพาะรายการในหน้า), validation, empty state สั้น และประโยคผลที่ตามมาหนึ่งประโยคต่อ ConfirmDialog แบบ destructive; R7 disclaimer ทางการแพทย์/กฎหมายเหลือเพียง "บันทึกสุขภาพเป็นข้อมูลที่คุณบันทึกเอง" ท้าย wellness hub และ "เนื้อหาจากโรงพยาบาลผู้เผยแพร่" ท้าย knowledge detail (รอหน่วยงานพันธมิตรยืนยันว่าเงื่อนไขการใช้งานครอบคลุมแล้วจึงลบได้). การแชร์นัดหมายของครอบครัวแสดงสถานะเดียวต่อผู้ดูแล × หน่วยบริการ ("แชร์นัดหมาย: เปิดอยู่" / "รอผู้ดูแลยอมรับ" / "แชร์นัดหมาย: ปิด") ไม่แสดงชื่อเวอร์ชันสัญญา และรายการข้อมูลที่เห็นอยู่ใน `<details>` "ผู้ดูแลจะเห็นอะไรบ้าง"; หน้าบัญชี LINE ใช้หัวข้อสถานะเดียว (พร้อมใช้งาน / ต้องเพิ่มเพื่อน / กำลังตั้งค่าเมนู / ตรวจสอบไม่ได้) พร้อม action หนึ่งอย่าง. งานประจำวันของ อสม. และเจ้าหน้าที่ (PR 2): การอ่านผ่านเครือข่ายแสดง badge "ดูอย่างเดียว" พร้อมบรรทัดเดียว "การเปิดดูถูกบันทึก" แทน Alert; เมื่อผู้ใช้ทำต่อไม่ได้ (READ_ONLY, PROGRAM_NOT_MANAGEABLE หรืออ่านผ่านเครือข่าย) หน้ารายละเอียดผู้ป่วยไม่แสดงการ์ดขั้นตอนถัดไป; การบันทึกนอกโปรแกรมคงบรรทัดเดียว "บันทึกนอกโปรแกรม จะไม่อยู่ในรายงานโปรแกรม"; การอัปโหลดรูปใช้ "JPG, PNG หรือ WEBP ไม่เกิน 25 MB"; directory ใช้ chip ขอบเขตหนึ่งอัน. `app/copy-distill.test.ts` ตรวจ string literal และ JSX text ใน `app/app/personal`, `app/app/family`, `app/line` (R1, R2, R7) และในโฟลเดอร์งานประจำวันของเจ้าหน้าที่ admin onboarding provisioning workforce การตั้งค่าและเนื้อหาของโรงพยาบาล และหน้า auth สาธารณะ (R2) และข้อยกเว้นต้องระบุพร้อมเหตุผลในไฟล์ทดสอบ. เครื่องมือของผู้ดูแลระบบ/แอดมินโรงพยาบาล (PR 3): ข้อความผลที่ตามมาใน ConfirmDialog คงไว้ ยกเว้นเมื่อประโยคเดียวกันอยู่นอก dialog (ลบฉบับนอก dialog); กติกาการนำเข้าผู้ป่วยอยู่ใน `<details>` "กติกาการนำเข้า" ที่ปิดไว้; บันทึกการกู้คืนเมื่อการเชื่อมต่อขาดหายของการเพิ่มเจ้าหน้าที่หลายคนอยู่ใน `<details>` "ถ้าการเชื่อมต่อขาดหาย"; การส่งออกรายงานคงบรรทัด "การส่งออกถูกบันทึก"
- **2026-11-20 (PATIENT-SERVICES-HUB):** เมนูที่ 4 ของผู้ป่วยชื่อ “บริการ” เหมือนกันทุกที่ (UI-01, แท็บล่าง, sidebar, breadcrumb, ชื่อหน้า, LINE Rich Menu/quick reply) และเปิด `/app/personal/care` เป็น hub เดียว: `PageHeader` “บริการ” มีปุ่มรอง “ขอรับบริการ” (`/app/personal/services`, ชื่อหน้า “ขอรับบริการ”, breadcrumb บริการ › ขอรับบริการ) และ `HomeHospitalChip` เมื่อมีโรงพยาบาลที่ยังดูแลมากกว่าหนึ่งแห่ง; `LocalNavigation` “ครั้งบริการ / การติดตาม” สลับแผงที่ server render มาแล้วทั้งสองแผง บันทึก `?tab=` ด้วย `history.replaceState` (ไม่โหลดใหม่ คงตำแหน่ง scroll). “ครั้งบริการ” ใช้ `ServiceProgressCard` ร่วมกับมุมมองผู้ดูแล โดยผู้ป่วยเท่านั้นได้ `links` (ตัวเลขครั้งที่เสร็จ/ปัจจุบันเป็นลิงก์ 44px, ครั้งล็อกเป็นข้อความ, รายการ “ครั้งที่ผ่านมา”, บรรทัดเดียว “ครั้งนี้บันทึกการติดตามแล้ว · ดูในแท็บการติดตาม” ตั้งแต่ครั้งที่ 3). “การติดตาม” เป็นรายการลิงก์หนึ่งแถวต่อครั้ง: “ครั้งที่ N · ติดตาม {วันที่}” (หรือ “ก่อนเริ่มโปรแกรม · …”) → บรรทัดผลจาก `followupAchievementLine` ชุดเดียวกับเจ้าหน้าที่ + ป้าย success “เกิน 70%” เฉพาะเมื่อเกินเกณฑ์ → “ปรับแผน: … · อุปสรรค: …” เฉพาะช่องที่มีค่า; คำนวณไม่ได้ = ไม่มีบรรทัดอัตรา ไม่มีข้อความแทน; ว่าง = “การติดตามผลเริ่มตั้งแต่ครั้งที่ 3”. คำว่า “การติดตาม” ใน hub หมายถึง PatientFollowup เท่านั้น ลิงก์ท้ายหน้า “ประวัติการรับบริการ” ไปหน้าความสัมพันธ์ (`app/app/personal/care/page.test.tsx`, `patient-followup-summaries.test.tsx`)
- **2026-11-20 (OSM-SCREENING-IN-ROUND1):** อสม. ไม่มีเมนู/แท็บ/ปุ่ม LINE “คัดกรอง” แยก แบบประเมิน PAM/PROMs ของโปรแกรมทำจากครั้งที่ 1 ใน “จัดบริการ” เท่านั้น แท็บล่างที่ 4 ของ อสม. คือ “จัดบริการ” และหน้าแบบประเมินไฮไลต์แท็บนั้น OSM Rich Menu/quick reply มี 3 ปุ่ม: ผู้ป่วยที่ดูแล · จัดบริการ · งานทั้งหมด (กริดปรับตามจำนวนปุ่มเหมือนเดิม) รายละเอียดแบบประเมินที่ผูกโปรแกรมมีปุ่มรอง “กลับไปครั้งที่ 1” และไม่มีปุ่ม “ผู้ป่วยรายถัดไป” หน้าแบบประเมินใหม่ที่ไม่ผูกโปรแกรมขณะครั้งที่ 1 ยังขาดแบบนั้น ใช้ `Alert` warning บรรทัดเดียว “ผู้ป่วยอยู่ในครั้งที่ 1 ของโปรแกรม บันทึกจากครั้งที่ 1 เพื่อให้นับในโปรแกรม” + ปุ่มหลัก “บันทึกในครั้งที่ 1” แทนคำเตือน “บันทึกนอกโปรแกรม” (ไม่ซ้อนสองคำเตือน) แบบฟอร์มยังอยู่ด้านล่าง (`screenings/new/page.test.tsx`, `screenings/[screeningId]/page.test.tsx`)
- **2026-11-30 (MOB-SHELL, ADR-0036):** mobile shell แบ่งหน้าเป็น root/stack/flow จากตารางเส้นทางเดียวที่มี test ครอบทุก `page.tsx`; header ของ root และแถบบนของ stack/flow สูง 56px (`--app-mobile-bar-height`), แถบบน sticky ชิดขอบบนและเต็มความกว้างข้าม gutter (`--app-main-gutter`), skeleton แสดงแถบเดียวกันระหว่าง stream, flow ไม่มีแท็บล่าง; ลิงก์ย้อนกลับในแผงหัวหน้าถูกแทนด้วยปุ่ม “ย้อนกลับ”/“ปิด” ที่ผ่าน navigation guard และ exit guard ของหน้า. `--app-header-height` 72px ยังใช้กับ brand row ของ sidebar. Desktop ไม่เปลี่ยน
- **2026-11-30 (MOB-KIT, ADR-0036):** ต่ำกว่า `sm` dialog ขนาด `compact` (รวม `ConfirmDialog` และ credential hand-off) แสดงเป็น bottom sheet ที่อยู่เหนือแป้นพิมพ์ และไม่ปิดเมื่อแตะด้านหลัง (ดู Dialog). เพิ่ม `StickyActionBar` ให้การมอบหมาย อสม. หลายคน และฟอร์มสร้าง/เลื่อนนัดหมาย; บน desktop ปุ่มของฟอร์มนัดหมายย้ายจากในแผง “ตรวจสอบก่อนบันทึก” มาอยู่ใต้แผง ส่วนอื่นของ desktop ไม่เปลี่ยน
- **2026-11-30 (MOB-M4A, ADR-0036):** เพิ่ม `ListRow`/`ListSection`; หน้าแรกผู้ป่วยใช้ “สิ่งที่ต้องทำวันนี้” แทนการ์ด “บริการครั้งปัจจุบัน” และข้อมูลบริการตามโรงพยาบาลที่เลือก; หน้ารายละเอียดนัดของผู้ป่วยย้ายปุ่มเข้า `StickyActionBar` ต่ำกว่า `lg`. “ขอเลื่อนนัด” ยังเป็น dialog เต็มจอ (1–3 วันเวลาและเหตุผล) และยังไม่มี badge บนแท็บนัดหมาย. desktop ไม่เปลี่ยนนอกจาก section ใหม่บนหน้าแรก
- **2026-12-01 (MOB-M4B-1, ADR-0036):** ต่ำกว่า `lg` เท่านั้น: หน้านัดหมายของผู้ป่วย — ชิปเลือกผู้รับบริการและตัวกรองโรงพยาบาลเป็นแถวเดียวเลื่อนแนวนอน (ยังเป็นลิงก์ `aria-current`), แท็บ ที่จะถึง/ประวัติ เป็น segmented สองช่องเต็มความกว้าง, แถวนัดของผู้ป่วยและครอบครัวมีช่องวันที่ 48px (`AppointmentListRow` `leadingDate`, aria-hidden เพราะ `<time>` เต็มยังอยู่ในแถว), ข้อความ "ผู้ป่วยแชร์เฉพาะนัดที่จะถึงใน 90 วัน" เป็นบรรทัด muted และ "ขอรับบริการ" เป็นปุ่ม secondary; หน้าบริการ — แท็บเต็มความกว้าง (`LocalNavigation` `fillBelowLg`), ชิปรายครั้งยังเป็นลิงก์ในแถวเลื่อนได้, summary "บันทึก" เป็นปุ่ม secondary ท้ายแถวรายการ (ชื่อที่อ่านได้ยังเป็น "บันทึก · {รายการ}") และฟอร์มเปิดใต้แถว, "ทำแล้ว" ที่มีรายการพับเป็น "ทำแล้ว N รายการ", การติดตามเป็นการ์ดพร้อมแถบอัตราความสำเร็จแบบตกแต่ง; ทั้งหมดนี้เฉพาะมุมมองผู้ป่วย การ์ดของเจ้าหน้าที่/ผู้ดูแลไม่เปลี่ยน. หน้าขอรับบริการยังเป็นหน้า (ไม่ใช่ sheet): บริการที่ต้องการและช่วงเวลาที่สะดวกเป็น radio group เนทีฟชุดเดียวทุกขนาดจอ (บริการเป็นแถวเลือกเต็มความกว้าง ตั้งแต่ `lg` สามคอลัมน์; ช่วงเวลาเป็น segmented สามช่อง) ปุ่มส่งอยู่ใน `StickyActionBar` ท้ายฟอร์ม โดยต่ำกว่า `lg` สรุปในแถบเป็นชื่อโรงพยาบาลของฟอร์มนั้น และ "ขอเพิ่มบริการ" มาก่อน "คำขอของคุณ" ทุกขนาดจอ (ลำดับ DOM)
- **2026-12-01 (MOB-M4B-2, ADR-0036):** ต่ำกว่า `lg` เท่านั้น desktop ไม่เปลี่ยน: หน้าข้อมูลสุขภาพ — 13 รายการคงลำดับ DOM 1→13 ตาม Canva; ชื่อ-สกุล/อายุเป็นแถวสองคอลัมน์ใต้ชิปโรงพยาบาล (หัวข้อ "ข้อมูลทั่วไป" เป็น sr-only), น้ำหนัก/ส่วนสูง/BMI/รอบเอวเป็นไทล์ 2×2 (ค่าใหญ่ tabular-nums, วันที่ · แหล่งที่มาเล็ก muted, คำอธิบาย BMI ตัดที่สองบรรทัด), โรคประจำตัว/ประวัติครอบครัว/ผู้ติดต่อฉุกเฉินเป็นการ์ดป้ายซ้ายค่าขวา, ลิงก์ค่าที่วัดเอง/ยา/นัดถัดไป/แผนสุขภาพเป็นแถวเต็มความกว้างมีลูกศร, เบอร์ อสม./โรงพยาบาลเป็นปุ่มโทร 44px, รายการยาแสดงสามแถวแรกด้วย CSS (ทุกรายการยังอยู่ใน DOM) และบอกจำนวนที่เหลือ ("และอีก n รายการ") พร้อมลิงก์ "ดูยาทั้งหมด" และลิงก์ "ค่าที่วัดเอง" ท้ายหน้าซ่อน; หน้ายา — การแจ้งเตือน LINE เป็นแถวลิงก์เดียวไป `/app/settings` (อ่านอย่างเดียว), รายการยาเป็นแถวกะทัดรัดที่ลิงก์ "ดูรายละเอียด" ครอบทั้งการ์ด ข้อความประกอบตัดสองบรรทัด ไม่มีชิปเวลา (DTO รายการไม่มีเวลา), กำลังติดตาม/หยุดติดตามแล้วยังซ้อนกัน และ `StickyActionBar` "เพิ่มรายการยา" (เมื่อไม่ได้เลือกรายการและ disclosure ปิด) เปิด disclosure เลื่อนไปและโฟกัส summary; หน้าครอบครัว — ปุ่ม "สร้างลิงก์คำเชิญ" อยู่ใน `StickyActionBar` ท้ายฟอร์ม, การ์ดคำเชิญ/ผู้ดูแล/ผู้ป่วยกะทัดรัด (`SavedRecordCard` `density="compact"`) ชื่อกับสถานะในแถวเดียว วันที่เป็นบรรทัด muted ที่ขึ้นบรรทัดใหม่ได้ ปุ่มสูง 44px เรียงแถวที่ขึ้นบรรทัดใหม่ได้
- **2026-12-02 (MOB-M5-1, ADR-0036):** ต่ำกว่า `lg` เท่านั้น: หน้าจัดบริการ — แถวผู้ป่วยเป็นการ์ดกะทัดรัด (ยังไม่ใช่ `ListRow` เพราะมีหลาย action): ชื่อกับ HN บรรทัดเดียวเมื่อพอ บรรทัด อสม. แยก, สถานะกับสิ่งที่ต้องติดตามเป็นแถวเดียวที่ขึ้นบรรทัดใหม่ได้, ข้อความครั้งปัจจุบันแล้วแถบรายครั้งที่ไม่ขึ้นบรรทัดใหม่แต่เลื่อนแนวนอนได้, ความเคลื่อนไหวล่าสุด/นัดถัดไปเป็นสองบรรทัด muted (ยังเป็น `<dl>` ลำดับเดิม), ปุ่มขั้นตอนถัดไปเต็มความกว้างโดย "ข้อมูลผู้ป่วย" อยู่ใต้ปุ่ม และ "ดูขั้นตอน" อยู่ท้าย; ช่องเลือกโรงพยาบาลกับปุ่มเลือก และช่องค้นหากับปุ่มค้นหา อยู่แถวเดียวกัน แผงเว้น 16px; ชิปตัวกรองยังเป็นฟอร์ม GET เลื่อนแนวนอนเหมือนเดิม. ทุกขนาดจอ (การเปลี่ยนเดียวบน desktop): บรรทัด muted "ผู้ที่มีสิ่งที่ต้องติดตามอยู่ด้านบน" ใต้หัวข้อรายการเมื่อมีผลลัพธ์ ตามลำดับที่ query ใช้อยู่แล้ว. หน้าผู้ป่วยที่รับผิดชอบ — แถวยังเป็นลิงก์เดียว สูงอย่างน้อย 64px มีลูกศร ชื่อแล้วบรรทัดรอง "{โรงพยาบาล} · HN {HN} · {สถานะผู้ป่วย}" (สถานะอยู่ในข้อความของลิงก์ ไม่ใช่ส่วนตกแต่ง) โดยซ่อนรายละเอียดและคอลัมน์สถานะของ desktop; "ค้นหาด้วย" กับช่องค้นหาอยู่แถวเดียวกัน สถานะผู้ป่วยแถวถัดไป; badge "ผู้ป่วยที่คุณดูแล" ในหัวหน้าซ่อน (`PageHeader` `hideActionsBelowLg`). `Panel` เว้น 16px ต่ำกว่า `lg` ด้วย `PANEL_COMPACT_BELOW_LG_CLASS_NAME`
- **2026-12-02 (MOB-M5-2, ADR-0036):** ต่ำกว่า `lg` เท่านั้น desktop ไม่เปลี่ยน: หน้ารายละเอียดผู้ป่วย — แท็บจริง (`?tab=`) คงเดิม (P1) ลิงก์แท็บ `px-3` เลื่อนแนวนอนได้ และแท็บที่เลือกถูกเลื่อนให้เห็นครั้งเดียวตอนเปิดหน้าโดยตั้ง `scrollLeft` ของ nav เท่านั้น (ไม่ใช้ `scrollIntoView` ไม่มี animation); สรุปผู้ป่วยเป็นสองคอลัมน์ HN/โรงพยาบาลแถวแรก สถานะทั้งสามคงป้าย `<dt>`; "ขั้นตอนถัดไป" ยังเป็นการ์ดเหนือแท็บ ไม่ใช่แถบติดล่าง (P2: แถบติดล่างจะย้าย action ไปท้าย DOM และ control เปิดโปรแกรมเป็นฟอร์มที่ซ้ำไม่ได้) ปุ่มเต็มความกว้าง กรณี BASELINE ปุ่มรองอยู่ใต้ปุ่มหลัก; ภาพรวม — ครั้งบริการเป็นรายการแนวตั้งใน `<ol>` เดิม (P3) แต่ละแถวสูงอย่างน้อย 56px ชื่อครั้ง (`RoundSummary.title`) ซ้าย สถานะขวา ครั้งที่กำลังทำมีบรรทัด "ทำแล้ว x/y รายการ" แถวที่เปิดได้เป็นลิงก์เดิมมีลูกศร แถวที่ล็อกยังเป็น `aria-disabled` พร้อมคำแนะนำ ตั้งแต่ `lg` เป็นการ์ดแนวนอนเหมือนเดิม; ลิงก์ After และลิงก์ของโปรแกรมเป็นแถวเต็มความกว้างมีลูกศร; ปุ่ม "จัดการผู้รับผิดชอบ" เต็มความกว้าง; ประวัติ — แต่ละปลายทางเป็นแถวเดียวที่ลิงก์ครอบทั้งแถว (`::after`) ชื่อซ้าย ข้อความลิงก์กับลูกศรขวา รายการโปรแกรมที่จบแล้วคงลิงก์ของตัวเอง; ข้อมูลผู้ป่วย — ลิงก์แก้ไขเต็มความกว้าง; แผงของหน้านี้เว้น 16px (`PANEL_COMPACT_BELOW_LG_CLASS_NAME`) ส่วน section ที่ใช้ร่วมกับหน้าอื่นยังไม่ปรับ
- **2026-12-02 (MOB-M5-3, ADR-0036):** หน้าขั้นตอนของครั้งบริการ (`…/rounds/[roundNumber]`) เป็น flow ต่ำกว่า `lg` (R2): แถบบนมีปุ่ม "ปิด" กลับไปหน้าที่เปิดเข้ามา หรือหน้าผู้ป่วยเมื่อไม่รู้ต้นทาง และไม่มีแท็บล่าง; ไม่มี stepper ใหม่เพราะหน้านี้เป็นขั้นตอนทีละหน้าผ่าน `?step=` อยู่แล้ว (R1). ต่ำกว่า `lg` เท่านั้น desktop ไม่เปลี่ยน: แผงของหน้านี้เว้น 16px ระยะบน `pt-4`; ปุ่มบันทึกของฟอร์มขั้นตอน (สัญญาณชีพ, รู้จักตัวฉันเอง และเครื่องมือครั้งที่ 1 ทั้งสี่) อยู่ใน `StickyActionBar` เป็นลูกตัวสุดท้ายของ `<form>` (R3) โดยเปิดผ่าน prop `stickySubmit` จากหน้านี้เท่านั้น หน้าบริการของผู้ป่วยไม่เปลี่ยน (R4; แทนที่โดย MOB-M6: ผู้ป่วยบันทึกในหน้า flow ที่ตรึงปุ่มบันทึกเช่นกัน); ข้าม/ยกเลิกการข้าม/"ขั้นตอนถัดไป" ยังอยู่ท้ายแผง เรียงซ้อนเต็มความกว้าง (dialog การข้ามไม่เปลี่ยน) และลิงก์หลักไปหน้า `/new` ของขั้นตอนเต็มความกว้าง; ตารางชีวิตที่บันทึกแล้วต่ำกว่า `sm` เป็นการ์ดป้ายซ้ายค่าขวาต่อแถว ตั้งแต่ `sm` เป็นตารางเดิม (R5)
- **2026-12-02 (MOB-M5-4, ADR-0036):** ต่ำกว่า `lg` เท่านั้น desktop ไม่เปลี่ยน: รายการนัดหมาย (`/app/appointments`, root) — ตัวกรองพับอยู่หลังปุ่ม "ตัวกรอง ({n})" เต็มความกว้างด้วย `CollapsibleBelowLg` (`src/components/ui/collapsible-below-lg.tsx`): ปุ่มมี `aria-expanded`/`aria-controls` และการพับแค่ใส่ `max-lg:hidden` ให้ region ฟอร์มจึง render ครั้งเดียวและค่าที่พิมพ์ไม่หาย ไม่ใช้ sheet/dialog/`<details>`/`hidden` เพราะจะซ้ำหรือซ่อนฟอร์มบน desktop (A1); n คือจำนวนตัวกรองที่ไม่ใช่ค่าว่าง (ไม่นับโรงพยาบาลและแท็บ) และเปิดอยู่แล้วเมื่อมีข้อผิดพลาดของตัวกรอง; ปุ่ม "ค้นหา" เต็มความกว้าง "ล้างตัวกรอง" ยังเป็นลิงก์; แท็บของรายการใช้ `HorizontalTabNav` (`src/components/ui/horizontal-tab-nav.tsx`, ย้ายจากหน้ารายละเอียดผู้ป่วยใน M5-2) ลิงก์ `px-3` (A4); แถวนัดหมายยังเป็นลิงก์เดียว เนื้อหาและ badge ครบลำดับเดิม `px-4 py-4` มีลูกศรท้ายชื่อผู้ป่วย และซ่อนบรรทัด "เปิดรายละเอียดนัดหมาย"; ไม่มีปุ่มตอบรับในรายการ (A2); สรุปงานหลายโรงพยาบาล `px-4 py-3` และสถานะว่าง `px-4 py-6`; "ดูรายการถัดไป" เต็มความกว้าง; ปุ่ม "สร้างนัด" คงอยู่ใต้หัวข้อ. หน้ารายละเอียดนัดหมาย (stack) — แค่แผงเว้น 16px (`PANEL_COMPACT_BELOW_LG_CLASS_NAME`) ฟอร์มตอบรับไม่ย้ายและไม่อยู่ในแถบติดล่าง (A3)
- **2026-11-24 (HOSPITAL-MAP-LINK):** ข้อมูลติดต่อโรงพยาบาลมีตำแหน่งบนแผนที่ได้หนึ่งจุดที่ OWNER ตั้งเอง (วางพิกัดหรือลิงก์ Google Maps แบบเต็ม ลิงก์แบบย่อใช้ไม่ได้). ทุกจุดที่แสดงที่อยู่ (`HomeHospitalContact`, รายการโรงพยาบาลของผู้ป่วย, `/app/hospitals/contacts`) แสดงลิงก์ข้อความ “เปิดแผนที่” ใต้ที่อยู่ผ่าน `HospitalMapLink` (`src/components/hospital-contact/hospital-map-link.tsx`): Google Maps URLs (`api=1`, ไม่ใช้ key), `target="_blank"`, `rel="noopener noreferrer"`, touch target 44px. ไม่ฝังแผนที่ ไม่มี iframe/ภาพ/สคริปต์จากผู้ให้บริการแผนที่ จึงไม่มีคำขอไปภายนอกจนกว่าผู้ใช้จะแตะ

- **2026-12-03 (MOB-M6-4):** ตัวเลื่อนแนวนอนที่มีรายการซึ่งโฟกัสไม่ได้ใช้ `ScrollRegion` ให้กด Tab เข้า region ที่มีชื่อได้เฉพาะเมื่อเนื้อหาล้น แถวลิงก์ ปุ่ม หรือแท็บที่โฟกัสได้ทุกรายการใช้ตัวเลื่อนเดิม
- **S1 (MOB-M6-4):** ครั้งบริการที่เปิดไม่ได้อ่านสถานะจากข้อความ ครั้งที่ล็อกใช้คำแนะนำเดิม ส่วนครั้งอื่นที่ยังเปิดไม่ได้มีข้อความสำหรับโปรแกรมอ่านหน้าจอว่า “ยังเปิดไม่ได้”
- **S3 (MOB-M6-4):** หน้ารายการนัดหมายของผู้ใช้ที่เข้าถึงหลายโรงพยาบาลแสดงชื่อโรงพยาบาลที่เลือกเหนือปุ่มตัวกรองต่ำกว่า `lg` โดยใช้ช่องเลือกเดิมในฟอร์ม

- **2026-12-04 (A2, S7):** ฟอร์มข้อมูลติดต่อโรงพยาบาลเตือนเมื่อวางลิงก์ที่มีเพียงจุดกึ่งกลางแผนที่ และแถบครั้งบริการในมุมมองผู้ป่วยใช้ `ScrollRegion` เพื่อให้โฟกัสและเลื่อนด้วยแป้นพิมพ์ได้เมื่อเนื้อหาล้น

- **2026-12-05 (VI.7):** หัวหน้าในแอปเพิ่มภาพ Concept D แบบตกแต่ง (`alt=""`, `aria-hidden`) ข้างชื่อหน้าเท่านั้น โดยไม่เปลี่ยนแผง `header-surface` สี ระยะ หรือลำดับหัวข้อ: `HomeHero` 48px (56px ตั้งแต่ `sm`) — พื้นที่ส่วนตัวใช้ภาพพื้นที่ผู้ป่วย พื้นที่ทำงานใช้ภาพโรงพยาบาล อสม. หรือภาพกลางตามบริบทที่เลือก และหน้ากำกับดูแลระบบคงแบบเดิม; `PageHeader` 40px (48px ตั้งแต่ `lg`) เฉพาะหน้าแรกของโมดูลหลักที่ส่ง `artwork` เอง; `AppHeader` บนมือถือเพิ่มภาพกลาง 32px เฉพาะพื้นที่ส่วนตัวโดยแถบยังสูง 56px. แถบบน stack/flow, sidebar, แท็บล่าง และหน้ารายละเอียด/ฟอร์ม/flow ไม่มีภาพ (ดู `docs/design/visual-identity.md`)
- **2026-12-05 (VI.8):** เมนูนำทางใช้ Hybrid Navigation: เฉพาะรายการที่เปิดอยู่ (`aria-current`) ซึ่งปลายทางมีภาพ จะแสดงภาพ Concept D ขนาดย่อ 24px ในช่องไอคอนเดิม 20px ทั้ง sidebar (กางและหุบ) และแท็บล่างบนมือถือ รายการอื่น เมนูยูทิลิตี หน้าหลักงาน "ข้อมูลสุขภาพ" และเมนูกำกับดูแลระบบคงไอคอนเส้นเดิม พื้นหลังรายการที่เลือก สีตัวอักษร sidebar 272/72px แถวแบรนด์ 72px และแถบล่าง 64px ไม่เปลี่ยน แถวแบรนด์ desktop เพิ่มภาพกลาง 32px เฉพาะพื้นที่ส่วนตัว ส่วน WorkspaceSwitch เมนูเพิ่มเติม และ MobileTopBar ไม่มีภาพ (ดู `docs/design/visual-identity.md`)
- **2026-12-07 (SERVICES-ONE-PATTERN):** การ์ดครั้งบริการของผู้ป่วยและผู้ดูแล (`ServiceProgressCard`) เรียงแบบเดียวกับแถว “จัดบริการ”: ชื่อโรงพยาบาล → `StatusBadge` (info; neutral เมื่อจบโปรแกรม/สิ้นสุดการดูแล) → “ครั้งที่ N · ทำแล้ว X/Y รายการ” → “ต่อไป: …” → `RoundStrip` ร่วมกับเจ้าหน้าที่ (เฉพาะครั้งที่เปิดแล้ว; ของผู้ป่วยเป็นลิงก์พื้นที่แตะ 44px รอบเม็ด 28px วงโฟกัสวาดบนเม็ดจึงไม่ถูกตัด) → `RoundStepTimeline` ของครั้งปัจจุบันเปิดอยู่เสมอ ขั้นตอนที่ยังไม่ทำมีบรรทัดผู้รับผิดชอบ และ “บันทึก” ของผู้ป่วย (ต่ำกว่า `lg` เป็นปุ่มรองกะทัดรัดใต้บรรทัดสถานะของขั้นตอน) แทนรายการสามกลุ่มเดิม; หน้าเจ้าหน้าที่ไม่เปลี่ยน
- **2026-12-10 (ENTRY-A):** หน้าเข้า Workspace LIFF เปลี่ยนเป็นแบบ A “แบรนด์กลางจอ ไม่มีการ์ด” (ดู Loading → Workspace entry screen): ถอดแถวหัว (ภาพ + DEMI) และการ์ดออก เครื่องหมายกลางจอมี arc สี `brand` บนรางสี `line` ระหว่างรอ และ badge `warning` เมื่อผิดพลาด, “DEMI” ท้ายจอตั้งแต่ `lg`, และเพิ่มปุ่ม “ปิดหน้านี้” (`liff.closeWindow()`) เฉพาะสถานะผิดพลาดใน LINE โดยไม่มีปุ่มลองใหม่; ข้อความทุกสถานะไม่เปลี่ยน
- **2026-12-17 (MOB-M6, ADR-0036):** ผู้ป่วยบันทึกรายการของครั้งบริการในหน้า flow ทีละขั้นตอน (`…/rounds/[roundNumber]/steps/[stepKey]`) ทุกขนาดจอ แทนฟอร์มใน `<details>` กลางไทม์ไลน์ ปุ่ม “บันทึก” ใน hub และหน้ารายครั้งเป็นลิงก์; “ปิด” ยกเลิก และบันทึกสำเร็จกลับไปหน้าที่เปิดมา
- **2026-12-17 (OSM-MY-VISITS):** Work Home ของ อสม. มี “นัดเยี่ยมของฉัน” ทุกขนาดจอ: นัดที่ยังไม่ปิดซึ่งตนเป็น อสม. ผู้รับผิดชอบ ทุกสถานที่ ในโรงพยาบาลที่เลือก แสดง 3 นัด (ยังไม่ได้ข้อสรุปก่อน แล้วใกล้ที่สุดก่อน) และ “ดูทั้งหมด (N)” ไปรายการนัดหมายที่กรอง “นัดที่ฉันต้องไป”. ต่ำกว่า `lg` อยู่ต่อจาก hero ก่อน “เมนูงาน”; ตั้งแต่ `lg` อยู่หลัง “รอคุณดำเนินการ”. Hero ของ อสม. ที่ไม่มีสิทธิ์ผู้ป่วยโดยตรงไปปลายทางเดียวกัน. นัดของ อสม. ในฐานะผู้ป่วยแสดงเป็นลิงก์ไปพื้นที่ส่วนตัวเท่านั้น ไม่โหลดข้อมูลบนหน้านี้ เพราะผู้ป่วยอาจเห็นจอระหว่างเยี่ยม
- **2026-12-19 (HOSPITAL-SUBTITLE-A):** ลูกค้าเลือกแบบ A: ชื่อโรงพยาบาลปัจจุบันบน `header-surface` เป็นข้อความ ไม่ใช่กล่อง. โรงพยาบาลเดียวเป็นบรรทัดรองใต้ `<h1>` ในคอลัมน์เดียวกัน (16px semibold `brand-strong` ไอคอนโรงพยาบาลชิดบรรทัดแรก ชื่อยาวตัดบรรทัดได้ ห่างชื่อหน้า 2px) ไม่มีพื้น ขอบ หรือเงา; ไม่มีโรงพยาบาลหรือขอบเขตทั้งระบบเป็นข้อความ `header-muted` ตำแหน่งเดียวกัน. ตั้งแต่สองโรงพยาบาลเป็นแถวสลับสูงอย่างน้อย 48px ใช้ชื่อแบบเดียวกันและ “เปลี่ยน” ขีดเส้นใต้พร้อมลูกศรลง โดยมี native `<select>` โปร่งใสทับทั้งแถว เลือกจากรายการที่เปิดอยู่แล้วส่งทันที ส่วนปุ่มที่เปลี่ยนค่าขณะรายการปิดรอ Enter หรือออกจากช่อง และ Esc คืนค่าเดิม; ชื่อสำหรับ screen reader คือ “เปลี่ยนโรงพยาบาล” และ focus ring แสดงบนแถว. ใน `HomeHero` ต่ำกว่า `lg` แถวอยู่ใต้ชื่อหน้าหลังเส้น `header-border` และตั้งแต่ `lg` อยู่ช่องขวาโดยไม่มีเส้น; ใน `context` ของ `PageHeader` มีเส้นทุกขนาดจอ. กติกา “สลับได้” อยู่ที่ `isSwitchableHomeHospital` ที่เดียว
- **2026-12-19 (HEADER-H1):** ลูกค้าเลือกแบบ H1 ให้หัวหน้ามีมิติ โดยคงแผง `header-surface` ระยะ และลำดับเดิม ไม่มี gradient แถบสี หรือพื้นเขียวทึบ. `HeaderBackdrop` วาดวงกลม `brand-pale` 180px และขาวโปร่ง 45% 92px ที่มุมขวาบนใต้เนื้อหา; ตัดขอบเฉพาะชั้นวงกลม ห้ามใส่ `overflow-hidden` หรือ `isolate` ที่แผง เพราะ action บางตัวกางรายการเลยแผง. `HeaderTile` เป็น tile สีขาวมุม `panel` เงา `shadow-raised`: `HomeHero` 60px (64px ตั้งแต่ `sm`) ภาพ 42px (44px); `PageHeader` 52px (56px ตั้งแต่ `lg`) ภาพ 36px (40px). `PageHeader` ที่ไม่มีภาพแสดงไอคอนแบบเส้น 24px ของโมดูลบน tile 44px (48px ตั้งแต่ `lg`) ตาม pathname; หน้าใน `/app` ที่ไม่มีโมดูลตรงให้ระบุ `icon`, `icon={null}` คือไม่มี tile และหน้านอก `/app` ไม่มี tile. Skeleton จอง tile ขนาดเดียวกันแต่ไม่มีวงกลม. ขนาดภาพของ `HomeHero` และ `PageHeader` ใน VI.7 ถูกแทนด้วยค่านี้
- **2026-12-19 (TABS-1):** แท็บแบบลิงก์ทุกหน้าใช้ `TabLinks` ตัวเดียว. Underline: สูง 48px padding 16px (12px ต่ำกว่า `lg`) เส้นใต้ `action-primary` 2px บนเส้น `border` เลื่อนแนวนอนได้และเลื่อนให้เห็นแท็บปัจจุบันเมื่อเปิดหน้า (`HorizontalTabNav`) focus ring อยู่ด้านในเพราะกรอบเลื่อนตัดวงนอก; ใช้กับคำขอบริการผู้ป่วย (เดิมเป็นปุ่ม), ผู้ใช้และสิทธิ์, เจ้าหน้าที่และ อสม., นัดหมาย และรายละเอียดผู้ป่วย. Segmented: หน้าตาเดียวกับ `LocalNavigation`; ใช้กับขอบเขตรายงาน. นัดหมายของผู้ป่วยคงแบบผสมของ MOB-M4B-1 (`segmentedBelowLg`): segmented ต่ำกว่า `lg` และ underline ตั้งแต่ `lg`. ไม่รวมตัวบอกขั้นตอน ชิปตัวกรอง และแท็บฝั่ง client
- **2026-12-19 (UI-POLISH):** `HorizontalTabNav` เลื่อนให้เห็นแท็บที่ได้ keyboard focus ครบทั้งแท็บด้วย (ไม่เลื่อนเมื่อกดด้วยเมาส์หรือนิ้ว เพราะลิงก์จะขยับหนีก่อนปล่อย). `HomeHospitalSwitcher` มี `presentation`: `row` (ค่าเริ่มต้น บนแผงหัวหน้า) และ `field` (กล่องขาวบนพื้นหน้า กดได้ทั้งกล่อง focus ring อยู่รอบกล่อง) ใช้กับรายงานโรงพยาบาล. Tile ของ `PageHeader` และ skeleton อยู่กึ่งกลางบรรทัดแรกของชื่อหน้า ชื่อยาวหลายบรรทัดจึงไม่ดึง tile ลงมา; `HomeHero` ยังจัดกึ่งกลางกับชื่อหน้าและชื่อโรงพยาบาลเหมือนเดิม
- **2026-12-19 (EMPTY-STATE):** ส่วน รายการ หรือผลค้นหาที่ว่างใช้ `EmptyState` (`src/components/ui/empty-state.tsx`) ตัวเดียว: `title` หนึ่งบรรทัด, คำอธิบายสีรองและ `action` หนึ่งอย่างเมื่อจำเป็น; `className` ใช้กำหนดระยะจาก parent เท่านั้น. หน้าตาเดียวทุกหน้า: พื้น `surface` เส้นประ `border` มุม `panel` padding 20px/24px (28px ด้านข้างตั้งแต่ `sm`) ชิดซ้าย ไม่มีไอคอน ภาพ หรือพื้นสี และ title ไม่ใช่ heading. ข้อความ “ยังไม่มี…” บรรทัดเดียวในการ์ดที่มีเนื้อหาอื่นอยู่แล้วคงเป็นข้อความสีรอง ไม่ใส่กล่อง. ห้ามเขียนกล่องเส้นประเองในหน้า; `app/empty-state-guard.test.ts` ตรวจ. ไม่รวม error/alert และ loading

### Local Navigation

แท็บที่แต่ละช่องมี URL ของตัวเองใช้ `TabLinks` (`src/components/ui/tab-links.tsx`) ซึ่งเป็นลิงก์ใน `<nav>` และมี `aria-current="page"` ช่องเดียว: `variant="underline"` สำหรับส่วนต่าง ๆ ของหน้าหรือรายการเดียวกัน, `variant="segmented"` สำหรับสลับมุมมองหรือขอบเขต 2–3 ทาง. ห้ามเขียนคลาสแท็บเองในหน้า และห้ามใช้ปุ่ม (`buttonClassName`) เป็นแท็บ เพราะปุ่มหลักหมายถึงการลงมือทำ (TABS-1)

แท็บที่เปลี่ยนเฉพาะ state ฝั่ง client ใช้ `LocalNavigation` เป็น segmented button group (`aria-pressed`) เมื่อ operation เดียวมีหลายมุมมองจริง ไม่สร้าง sidebar route ซ้ำ; การนำเข้าผู้ป่วยใช้ Excel เท่านั้น ไม่มีโหมดเพิ่มรายบุคคล

## Do's and Don'ts

### Do:

- **Do** ใช้ semantic tokens และ shared primitives แทน raw color, radius และ shadow ใหม่
- **Do** รักษา control touch target อย่างน้อย 44px บน mobile (desktop sidebar ใช้ข้อยกเว้น density ที่ระบุใน Navigation) และ focus-visible ที่มี contrast ชัดเจน
- **Do** ใช้ PageHeader, Panel, Alert และ StatusBadge เพื่อทำให้ hierarchy และ state สม่ำเสมอ
- **Do** ใช้ native form semantics, label association, `aria-current` และ navigation links ที่เข้าถึงได้ด้วย keyboard
- **Do** ใช้ `Form` จาก `next/form` (action เป็น string path) สำหรับฟอร์มค้นหา/ตัวกรองแบบ GET แทน `<form method="get">` เพื่อให้เปลี่ยนหน้าฝั่ง client ไม่โหลด document ใหม่ (ใน LINE จะขึ้นหน้า “กำลังเปิด DEMI”); `Form` ไม่ส่ง `name`/`value` ของปุ่ม submit ให้ใช้ hidden input แทน (`app/get-form-navigation.test.ts`)
- **Do** ใช้ `Link`, `next/form` หรือ `router.push/replace/refresh` สำหรับการทำงานภายใน `/app/*`; อนุญาต full document navigation เฉพาะ LIFF entry, LIFF/LINE workflow และ account/recovery (`app/workspace-liff-*`, `app/line/**`), การส่งต่อไป credential flow อื่นผ่าน activation/mediated password-reset handoff (`workforce-new-workspace.tsx`, `workforce-activation-control.tsx`, `mediated-password-reset-control.tsx`, `patient-activation-actions-workspace.tsx`, `src/components/credential-handoff/credential-handoff-dialog.tsx`), logout, file downloads และ bootstrap recovery เดิมเท่านั้น (`app/document-navigation.test.ts`). การ refresh หลังผลบันทึกไม่ชัดเจนต้องคง `data-navigation-guard="unknown-outcome"` จนข้อมูลใหม่จาก server มาถึง; ไม่ส่ง mutation ซ้ำอัตโนมัติ
- **Do** ใช้ border + whitespace + status text ก่อนเพิ่ม elevation

### Don't:

- **Don't** ใช้ hidden navigation หรือ hidden button เป็น authorization
- **Don't** เพิ่ม arbitrary color/radius/shadow เช่น hex หรือ pixel value ใหม่โดยไม่เพิ่ม token ที่มีความหมายร่วม
- **Don't** สร้าง dashboard metrics, clinical statistics, imagery หรือ claim ที่ยังไม่มี product requirement
- **Don't** รวม Patient Provisioning กับ Patient Activation หรือแยก Excel เป็น application-level destination ใหม่
- **Don't** ใช้ decorative gradient, glass, nested cards หรือ card ทุก section แทนข้อมูล hierarchy

### Hospital reporting — RPT-UX

OWNER สลับ “โรงพยาบาลของฉัน” / “ลูกข่าย (n)” ที่หัวรายงาน; ผู้ที่มีหลายโรงพยาบาลเลือกด้วย `HomeHospitalSwitcher` แบบ `presentation="field"` (กล่องขาวที่กดได้ทั้งกล่อง) ใต้ตัวสลับขอบเขต: เลือกจากรายการแล้วเปิดรายงานทันทีและคงมุมมองเดิม ส่วนปุ่มที่เปลี่ยนค่าขณะรายการปิดรอ Enter หรือออกจากช่อง และ Esc คืนค่าเดิม; ไม่มี JavaScript ใช้ปุ่ม “เปลี่ยน” ใน native form เดียวกัน. Work Home ใช้ “รายงานลูกข่าย” ไป network scope ด้วย audience เดิมและไอคอนเครือข่าย โดยแยก key ของ network scope เพื่อคงลำดับทางลัดงานเดิม; จำนวนลูกข่ายทั้ง switcher และหน้า network ใช้ `children` จาก report target groups ชุดเดียวกัน (ไม่ใช่จำนวนรายงานที่โหลดสำเร็จ); นำเมนู “เขตความรับผิดชอบ” ออก; URL `/app/hospitals/areas` redirect ไป `/app/hospitals/reporting?scope=network`. ลูกข่ายใช้ตาราง 9 ค่าเดิมแยกรายโรงพยาบาลและลิงก์ชื่อไปสรุปเฉพาะแห่ง ไม่มี patient rows หรือ Program links; ลิงก์จากรายการใช้ `scope=network&target=...` เพื่อคง aggregate-only แม้ผู้ใช้จะเป็น OWNER ของลูกข่ายโดยตรงด้วย (รายงานของตนเองยังเข้าทาง own picker).

รายงานโรงพยาบาลของฉันเรียง KPI 7 ช่อง (8 ช่องเมื่อรวมผู้ที่สิ้นสุดการดูแล) → “ภาพรวมการจัดบริการ” (donut สถานะ Program, แถบบันทึกเครื่องมือรายครั้ง, แถบความคืบหน้ารอบที่ยืนยันเสร็จสิ้น) → export preview → ตัวกรอง → รายการ Program แบบ `<details>` (RPT-DASH-01, 2026-10-27). กราฟใช้ `src/components/reporting-charts/` (Recharts): SVG เป็น `aria-hidden` ไม่มี tab stop, ทุกค่ามีรายการข้อความกำกับข้างกราฟพร้อมลิงก์ตัวกรองเดิม, ไม่มี animation/tooltip, สี `brand`/`brand-muted` และไม่แสดงเปอร์เซ็นต์; ข้อมูลว่างหรือไม่พร้อมใช้งานแสดงข้อความแทนกราฟ ไม่แสดงเป็นศูนย์. หน้า Parent exact-Child วาด donut และแถบบันทึกกิจกรรมจาก 9 ค่าเดิมโดยไม่มีลิงก์. กลุ่มความคืบหน้าไม่ซ้อนกันและรวมเท่ากับ Program ทั้งหมดของ cohort: ACTIVE ที่ยังไม่มี Final Assessment แบ่งเป็นรอบ 0–5 และ “ครบ 6 รอบ · รอ After” (`progress=6`); ACTIVE ที่มี Final Assessment อยู่ใน “บันทึก After แล้ว · รอจบ Program” (`progress=AFTER_RECORDED`) ไม่ว่ามีกี่รอบ; COMPLETED อยู่ใน “สิ้นสุด Program” เท่านั้น. เมื่อรวมผู้ที่สิ้นสุดการดูแล Program ที่ยังไม่จบอยู่ใน “สิ้นสุดการดูแลก่อนจบโปรแกรม” (`status`/`progress=CARE_ENDED`) เท่านั้น ทั้งใน KPI, donut (สี `line-strong`) และแถบความคืบหน้า; มุมมองอื่นไม่แสดงค่านี้ ([ADR-0045](docs/adr/0045-care-end-closes-program.md)). Histogram ยังคงใช้ grouped RoundCompletion query โดยกรอง ACTIVE ที่ยังไม่มี After ก่อนจัดกลุ่ม; cursor version ใหม่ปฏิเสธ continuation ที่ลงนามก่อนเปลี่ยนนิยามตัวกรอง. ใช้ semantic tokens เดิม border-border / bg-surface / text-text / text-text-muted, rounded-control / rounded-panel, focus-ring และ touch target ≥44px. แถว Program เรียงซ้อนบนมือถือ; ตารางลูกข่ายแสดง label/value สองคอลัมน์บนจอเล็ก ไม่มี horizontal page scroll. Global ADMIN ใช้แถวขยายชุดเดียวกันโดยไม่มีลิงก์รายละเอียด Program; MEMBER export ไม่เปลี่ยน.

### Credential hand-off — one dialog (2026-11-25)

ทุก one-time credential hand-off ที่แสดงลิงก์ (เปิดใช้งานเจ้าหน้าที่/อสม./Child Owner, เปิดใช้งานผู้ป่วย, คำเชิญผู้ดูแล และรีเซ็ตรหัสผ่านแบบออนไลน์) ใช้ `src/components/credential-handoff/` ชุดเดียว: `CredentialHandoffDialog` (หรือ `useCredentialHandoffStep` เมื่อ flow มี ModalDialog ของตัวเองอยู่แล้ว เช่นรีเซ็ตรหัสผ่าน) เรียงเนื้อหาเป็น วันหมดอายุ “ลิงก์หมดอายุ …” → ข้อความใช้ครั้งเดียวของ flow → QR พร้อม “บันทึกรูป QR Code” / “แชร์รูป QR Code” (PNG 720px, ชื่อไฟล์แยกต่อ flow) และคำเตือน “ส่งให้เจ้าของบัญชีเท่านั้น ห้ามโพสต์ในกลุ่ม และลบรูปเมื่อใช้งานเสร็จ” → ช่องลิงก์พร้อม “คัดลอกลิงก์” / “แชร์ลิงก์” → ปุ่มเฉพาะ flow → footer “ส่งมอบแล้ว”. ขณะลิงก์ยังแสดงอยู่ Esc, ปุ่มปิด และ back gesture ของ Android (native dialog `cancel`) เปลี่ยน dialog เดิมเป็นขั้นยืนยัน (“กลับไปที่ลิงก์” / “ปิดโดยไม่ส่งมอบ”) ไม่ซ้อน dialog; beforeunload และการกดลิงก์ภายในถูกถามก่อนเช่นกัน. ปุ่ม Back ของเบราว์เซอร์และการปัดย้อนกลับบน iOS เปิดขั้นยืนยันเดียวกันโดยหน้าไม่เปลี่ยน: ขณะลิงก์แสดงอยู่ `credential-history-guard.ts` เพิ่ม history entry ที่ URL เดิมไว้หนึ่งรายการให้ Back ใช้ไป เพิ่มใหม่เมื่อผู้ใช้กลับไปที่ลิงก์ และถอนออกก่อนปิด dialog. ข้อจำกัดที่ยังมี: Back อีกครั้งขณะขั้นยืนยันแสดงอยู่จะออกจากหน้า (เตือนแล้วและไม่กักผู้ใช้); การกดปุ่ม Back ค้างแล้วข้ามหลายหน้าไม่ถูกถาม; บน iPhone การปัดกลับไม่ถูกถามเมื่อลิงก์แสดงขึ้นหลังการแตะครั้งสุดท้ายเกิน 10 วินาที; หลังโหลดหน้าใหม่ Back ครั้งแรกจะไม่เกิดอะไรขึ้น. หลังปิด dialog แต่ละ flow แสดง Alert สั้นแบบ inline. มีเพียง kit นี้และ route ใบเปิดใช้งาน (`/app/workforce/slips`) ที่สร้าง branded QR ได้ (`src/components/credential-handoff/credential-handoff-ownership.test.ts`); ใบเปิดใช้งานแบบพิมพ์และรีเซ็ตแบบต่อหน้าอยู่นอกขอบเขต.

## Loading

ใช้ `LoadingIndicator` สำหรับการรอเปลี่ยนหน้าที่ไม่ทราบ layout ปลายทางและข้อความ busy แบบ inline: `sm` 16px, `md` 32px, track สี `line` และ arc สี `brand`. ใช้ `motion-safe:animate-spin`; reduced motion แสดงวงแหวนคงที่. Spinner เป็น `aria-hidden` และให้ข้อความใน `role="status"` สื่อสถานะ.

ใช้ skeleton (`animate-pulse` ใน `loading.tsx` เดิม) เมื่อทราบ layout ของเนื้อหาแล้ว ห้ามใช้ spinner และ skeleton พร้อมกันบนหน้าจอเดียวกัน.

**Workspace entry screen (ENTRY-A):** หน้าเข้า Workspace LIFF (`WorkspaceLiffEntryScreen` ใช้ทั้ง `/` และ `/workspace-liff-document`) ไม่มีการ์ดในทุกสถานะ: บน `canvas` มีเครื่องหมายกลางจอ 120px (136px ตั้งแต่ `lg`) เป็นวง `surface` ขอบ 3px สี `line` กับภาพ `workspace-entry` 64px (72px ตั้งแต่ `lg`) ตามด้วยหัวข้อ ข้อความ และคำใบ้โหลดนาน (กล่อง `info-soft`/`info` มุม 14px) ใน `role="status"` เดิม. ระหว่างรอ arc สี `brand` ยาวหนึ่งในสี่วงวิ่งบนรางขอบของวง (`motion-safe:animate-spin`; reduced motion เป็น arc คงที่ ตามกติกาเดียวกับ `LoadingIndicator`) — นี่คือตัวแสดงความคืบหน้าของหน้านี้ จึงไม่ใช้ `LoadingIndicator` ซ้ำ. สถานะผิดพลาดไม่มี arc แต่มี badge 38px สี `warning-soft`/`warning` ขอบ 3px สี `canvas` ที่มุมขวาล่างของวง. คำว่า “DEMI” ท้ายจอแสดงตั้งแต่ `lg` เท่านั้น เพราะตอน first paint แยก LIFF กับเบราว์เซอร์มือถือไม่ได้. ปุ่ม “ปิดหน้านี้” (primary, กว้างสุด `max-w-xs`, อยู่นอก live region) แสดงเฉพาะสถานะผิดพลาดเมื่อ SDK ในเอกสารนี้รายงานว่าอยู่ใน LINE แล้ว และเรียก `liff.closeWindow()` เท่านั้น; ไม่มีปุ่มลองใหม่หรือโหลดซ้ำ เพราะ `liff.init()` ที่หมดเวลายกเลิกไม่ได้และการโหลดซ้ำนับเข้า loop latch.
