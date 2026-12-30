# Printer Tracker

Two installable phone apps that share one printer list.

| Page | Who it's for |
| --- | --- |
| `https://YOUR-USERNAME.github.io/REPO-NAME/team/` | Everyone. Scan in, count, check out, return. |
| `https://YOUR-USERNAME.github.io/REPO-NAME/admin/` | Leads. All of that, plus typing serials, editing, deleting and Excel export. |

In a browser, each page only offers the download. The app itself runs from the home screen.

Do the setup on a computer. GitHub hosts the app. Firebase (Google, free tier) holds the shared list.

## 1. Put it on GitHub

1. Create a new **public** repository (free GitHub Pages needs public).
2. Choose **uploading an existing file**, then drag in everything from inside the unzipped folder: `team`, `admin`, `shared` and the loose files. Commit.
3. Go to **Settings > Pages**. Under **Branch**, pick `main` and `/ (root)`, then **Save**.
4. After a minute or two, open the team page on your phone.

It now works in demo mode, with data kept on that one phone. Steps 2 to 4 turn on sharing.

## 2. Create the shared database

1. At https://console.firebase.google.com, create a project. You can skip Analytics.
2. Open **Firestore Database** and create a database in **production mode**.
3. In **Project settings > Your apps**, add a **Web app** (the `</>` icon). Copy the values from the `firebaseConfig` it shows.
4. On GitHub, edit `shared/config.js` and paste those values between the quotes. Commit.

GitHub may email you about an exposed Google API key. A Firebase web key is meant to be public. The rules in step 4 are what protect the data.

## 3. Create the two codes

1. In Firebase, open **Authentication > Sign-in method** and turn on **Email/Password**.
2. In the **Users** tab, add these two users. Each password is the code people type in the app.
   - `team@example.com` with your team code
   - `admin@example.com` with a different, stronger admin code

Never put either code in the GitHub repository. It's public.

## 4. Turn on the rules

In **Firestore Database > Rules**, replace everything with the contents of `firestore.rules`, then **Publish**.

Don't skip this. It's what stops the team code from deleting the list, even if someone opens the admin page.

## 5. Check it

Sign in to Team on one phone and Admin on another. Scan a printer on one, and it should appear on the other within a few seconds.

## Good to know

- **Serial check:** only barcodes with 5 letters then 9 digits are accepted, like `WMZKN224702938`. Add other formats in the Admin app.
- **Remove and delete:** "Remove" moves a printer to the Removed list, where an admin can restore it. Only an admin can delete for good.
- **Offline:** scans wait on the phone and send when it's back online.
- **Someone leaves:** delete that user under Authentication and add it again with a new code. Everyone signs in again with the new code.
- **Sign-off slip:** in Check out, scan the printers, then tap **Print a slip only**, or check them out and print together. **Book strip** (the default) prints the last 4s two across in a strip just under 1 inch wide, on a 3x3 label, to cut out and stick in the checkout book. The other two layouts add lines for names and signatures. If two last 4s match, both get longer. A slip on its own doesn't change the list. Printing to a Zebra needs Android and Chrome. Any phone can use a regular printer.
- **Names:** people type their own name, so check-outs work on the honor system.

## Libraries included

Firebase JS SDK (Apache 2.0), barcode-detector and zxing-wasm (MIT, with ZXing-C++ under Apache 2.0), SheetJS Community Edition (Apache 2.0).
