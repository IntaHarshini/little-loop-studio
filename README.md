# Little Loop Studio — Crochet Storefront & Owner Studio

Mobile-friendly lavender & white web application for **Little Loop Studio** (`@littleloopstudio28`).

## Features
- **Storefront (`/`)**: Showcases handmade crochet creations with INR (`₹`) pricing, category filtering, search, product details modal, shopping bag, and **UPI payment** (UPI ID, QR code, UPI app deep link, and UTR/Transaction reference).
- **Phone Preview (`/phone-preview`)**: Interactive `390×780` mobile phone frame to preview both Storefront and Owner Studio from a desktop browser.
- **Custom Orders**: Dedicated section and product links directing customers to **@littleloopstudio28** on Instagram for bespoke designs, colors, and custom sizing.
- **Complaints & Care**: Built-in support form where customers can submit complaints with an optional Order ID.
- **Owner Studio (`/owner`)**: Passcode-protected dashboard where the owner can:
  - Upload new crochet pieces with photos and INR prices
  - Edit prices, descriptions, availability, or delete items
  - View incoming orders, verify UPI UTR payments, and update order statuses
  - Review and resolve customer complaints with resolution notes
  - Configure her **UPI ID**, Instagram handle, studio details, and passcode (plus a built-in **How to Edit** guide)

## Quick Start

```bash
npm start
```

Then open:
- Storefront: `http://localhost:3000`
- Phone View: `http://localhost:3000/phone-preview`
- Owner Studio: `http://localhost:3000/owner`
- Default Owner Passcode: `littleloop28` (changeable in **Owner Studio → Settings & UPI**)
