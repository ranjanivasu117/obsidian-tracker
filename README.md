# Obsidian tracker

A weekly project tracker for a small team. Each person signs in with their own email, edits from a phone or desktop, and sees colleagues' changes live.

- **Site:** static files in `docs/`, served by GitHub Pages.
- **Data and sign-in:** Firebase (Firestore and Authentication) on the free Spark plan.
- **No project data belongs in this repository.** It loads only after sign-in. The master list file is imported once, by the owner, inside the app.

## Go live

1. **Create the Firebase project.** At <https://console.firebase.google.com>, add a project and stay on the Spark plan. Analytics is not needed.
2. **Turn on sign-in.** Authentication > Sign-in method: enable *Email/Password* and *Google*. Under Settings > Authorised domains, add `<your GitHub login>.github.io`.
3. **Create the database.** Firestore Database > Create database, in production mode, in the region nearest the team (Singapore is `asia-southeast1`). The region cannot be changed later.
4. **Publish the security rules.** Firestore > Rules: paste `firebase/firestore.rules`, replace `OWNER_EMAIL` with the owner's email in lower case, then Publish.
5. **Connect the site.** Project settings > General > Your apps > Web app: register an app and copy its `apiKey`, `authDomain`, `projectId` and `appId` into `docs/config.js`. These identify the project and are not secrets; the rules control access.
6. **Turn on Pages.** GitHub Free serves Pages from public repositories only. Settings > General > Change visibility > Public, then Settings > Pages > Deploy from a branch > `main`, `/docs`.
7. **First sign-in.** The owner opens the site, chooses *First time here*, confirms the email, and loads the master list file.
8. **Give access.** In *Team*, add each member's email. They open the same link and choose *First time here*, or continue with Google.

## How the week works

- A week starts on Monday, Malaysia time. The closing day is set in *Team*.
- Unresolved progress and open next steps move into each new week until resolved or ticked done. An admin can switch this off in *Team*.
- Anyone can pick or add a project type and category from the project itself. The admin manages both lists in *Team*.
- Each project holds any number of client PICs with phone numbers. *Capacity* records solar (MWac and MWp) and storage (MWh) per project, with totals by type.
- Members land on the steps assigned to them after signing in.
- If two people edit the same progress entry, the second is shown the first's text and can combine both.

## Access

| | Member | Admin |
|---|---|---|
| Edit progress, next steps and project details | Yes | Yes |
| Add projects | Yes | Yes |
| Archive projects, manage members, set the closing day, back up | No | Yes |

## Change the code

```sh
npm install
npm run build   # writes docs/
npm test        # needs firebase-tools, Java 25 and Chrome
```
