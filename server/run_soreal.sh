cd /data/ngn/git/ArtPlay/pos/server
pm2 stop ideal soreal
pm2 delete ideal soreal 2>/dev/null # clear old entries so the settings take effect
pm2 start server.js --name ideal                          # reads .env
ENV_FILE=.env.soreal pm2 start server.js --name soreal    # reads .env.soreal
pm2 save
#ENV_FILE=.env.soreal pm2 start server.js --name soreal && pm2 save
#pm2 restart ideal soreal
