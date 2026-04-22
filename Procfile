# Nessun dyno permanente — il worker viene eseguito da Heroku Scheduler add-on.
# Aggiungi via: heroku addons:create scheduler:standard
# Poi in dashboard imposta il comando: node index.js  ogni ora (Every hour)
release: node -e "require('./db').migrate().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); })"
