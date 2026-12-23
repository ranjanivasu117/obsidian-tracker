#!/bin/sh
# Runs every test against local emulators. Needs firebase-tools, Java and Chrome.
set -e
sed "s/OWNER_EMAIL/owner@test.com/" firebase/firestore.rules > test/.rules
firebase emulators:exec --project demo-tracker "node --test test/weeks.test.js test/capacity.test.js test/rules.test.js && node test/e2e.mjs"
