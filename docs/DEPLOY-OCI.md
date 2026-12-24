# Deploy BunkarOS on Oracle Cloud (OCI) Always Free

One Ampere A1 machine runs everything: Caddy (HTTPS) → Node server on 127.0.0.1:8791 (serves the API and `app/dist`) → Postgres 16 on the same machine. Nightly database backups go to Object Storage.

Time: about 1 hour for part A, 1–2 hours for part B.
Values you choose are written `<LIKE_THIS>`. Commands run on the server unless marked **(your laptop)**.

---

## Part A. Create the account

### A1. Sign up
1. Go to https://signup.cloud.oracle.com/.
2. **Country:** India. Enter your name and an email you check. Verify the email.
3. **Account name** (tenancy): short, lowercase, for example `bunkaros`. It appears in sign-in URLs and can't be changed.
4. **Home region: choose carefully, it is permanent.** Always Free resources exist only in the home region.
   - India West (Mumbai) is nearest, but free Arm machines are often sold out there.
   - If A3 below keeps failing with "out of host capacity", you can't move regions later, so some people pick **Singapore** or **India South (Hyderabad)** from the start. Mumbai is still fine to try first.
5. Address and phone number, then the card.
   - A real credit card, or a debit card that works like one. Prepaid, virtual and PIN-only cards are refused.
   - Oracle places a small temporary hold to check the card. It is not charged on Always Free.
6. Accept the agreement and wait for the "Your account is ready" email (minutes to a few hours).

### A2. Secure the account
1. Sign in at https://cloud.oracle.com/ with the account name, then your email and password.
2. Turn on multi-factor authentication when asked (use an authenticator app). Do it for every founder who gets a login.
3. **Budget alert:** ☰ menu → Billing & Cost Management → Budgets → Create budget.
   - Name `zero-spend`, monthly amount `1` (in your billing currency), alert at 1% actual spend, to all founders' emails.
   - Any charge at all now emails you.
4. Optional, recommended before real partner data (see "Idle reclaim" at the end): Billing → Upgrade and manage payment → **Upgrade to Pay As You Go**. Use within the Always Free limits stays free.

### A3. Create the network
☰ → Networking → Virtual cloud networks → **Start VCN Wizard** → "Create VCN with Internet Connectivity".
- Name `bunkar-vcn`. Keep the default address ranges. Create.

Open web ports: the VCN → Subnets → the **public** subnet → its Default Security List → **Add Ingress Rules**:

| Source CIDR | Protocol | Destination port |
|---|---|---|
| `0.0.0.0/0` | TCP | 80 |
| `0.0.0.0/0` | TCP | 443 |

Then edit the existing rule for port 22: change its source from `0.0.0.0/0` to **your own public IP** followed by `/32` (find it at https://ifconfig.me). Postgres (5432) stays closed.

### A4. Create the machine
**(your laptop)** Make an SSH key if you don't have one:
```bash
ssh-keygen -t ed25519 -f ~/.ssh/bunkar_oci -C "bunkar-oci"
cat ~/.ssh/bunkar_oci.pub      # you'll paste this
```

☰ → Compute → Instances → **Create instance**:
1. Name `bunkar-1`.
2. **Image:** Change image → Canonical **Ubuntu 24.04** (the aarch64 build).
3. **Shape:** Change shape → Ampere → **VM.Standard.A1.Flex**, 2 OCPUs, 12 GB memory. It must show "Always Free-eligible".
4. **Networking:** `bunkar-vcn`, the public subnet, **Assign a public IPv4 address: yes**.
5. **SSH keys:** paste the `.pub` key.
6. **Boot volume:** specify a custom size, **100 GB** (of the 200 GB free).
7. Create. Note the **public IP** once it shows Running.

"Out of host capacity": try another availability domain in the same screen, or retry later (often early morning or late night works). Don't create a second account to get around it; that's against Oracle's terms.

### A5. Reserve the IP (so it never changes)
Instance → Attached VNICs → the VNIC → IPv4 addresses → edit the public IP → **Reserved public IP** → create one. Reserved IPs are free while attached.

### A6. Domain
Point a domain or subdomain at the IP: at your domain registrar add an **A record**, for example `app.<your-domain>` → `<PUBLIC_IP>`. HTTPS (and installing the app on phones) needs this. You can start without it and add it before partners use the app.

### A7. Object Storage bucket for backups
1. ☰ → Storage → Buckets → Create bucket `bunkar-backups`, Standard tier, **not public**.
2. Note the **namespace** (shown on the bucket page; also under Tenancy details).
3. Profile (top right) → My profile → **Customer secret keys** → Generate. Save the access key and the secret; the secret is shown once. These let the server upload backups over the S3-compatible API.

Part A is done. To let Kiro deploy, send the IP and add Kiro's SSH public key to `~/.ssh/authorized_keys` on the server; otherwise continue with part B yourself.

---

## Part B. Deploy

### B1. Log in and update
**(your laptop)**
```bash
ssh -i ~/.ssh/bunkar_oci ubuntu@<PUBLIC_IP>
```
On the server:
```bash
sudo apt update && sudo apt -y full-upgrade
sudo timedatectl set-timezone Asia/Kolkata
sudo apt -y install git curl ufw unattended-upgrades fail2ban
sudo dpkg-reconfigure -plow unattended-upgrades     # yes: install security updates automatically
```

### B2. Open ports on the machine too
Oracle's Ubuntu images ship with iptables rules that block everything except SSH, even after A3. Open 80 and 443 there as well:
```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

### B3. Swap (a safety net for builds)
```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### B4. Node 24
```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt -y install nodejs
node -v      # must print v24.x
```

### B5. Postgres 16
```bash
sudo apt -y install postgresql-16
sudo -u postgres psql -c "CREATE ROLE bunkar LOGIN PASSWORD '<DB_PASSWORD>' NOSUPERUSER NOCREATEDB NOCREATEROLE;"
sudo -u postgres psql -c "CREATE DATABASE bunkar OWNER bunkar;"
```
Make `<DB_PASSWORD>` long and random: `openssl rand -base64 24`.

- The `bunkar` user is not a superuser and can't create roles, so the server runs row-level security as the table owner with FORCE (`rlsMode` `owner`). This was tested on 2026-11-06: one unit sees only its own rows and a forged write is refused.
- Postgres listens only on localhost by default. Leave it that way.

Give Postgres a bigger cache (this also keeps memory use above Oracle's idle line):
```bash
sudo tee /etc/postgresql/16/main/conf.d/bunkar.conf >/dev/null <<'EOF'
shared_buffers = 3GB
effective_cache_size = 8GB
work_mem = 16MB
EOF
sudo systemctl restart postgresql
```

### B6. App user and code
```bash
sudo adduser --system --group --home /srv/bunkar bunkar
sudo -u bunkar git clone --branch platform-m18 https://github.com/Iampranjaldubey/BunkarOS.git /srv/bunkar/app
cd /srv/bunkar/app
sudo -u bunkar bash -c 'cd app && npm ci && npm run build && cd ../server && npm ci --omit=dev'
```
- If the repo is private, create a read-only deploy key on GitHub (repo → Settings → Deploy keys) and clone over SSH instead.
- Use `--branch main` once `platform-m18` is merged.

### B7. Settings (secrets)
```bash
sudo install -d -m 700 -o bunkar -g bunkar /etc/bunkar
sudo -u bunkar tee /etc/bunkar/env >/dev/null <<EOF
NODE_ENV=production
PORT=8791
HOST=127.0.0.1
TRUST_PROXY=1
DATABASE_URL=postgres://bunkar:<DB_PASSWORD>@127.0.0.1:5432/bunkar
BUNKAR_SECRET=$(openssl rand -base64 48 | tr -d '\n')
ADMIN_KEYS=shubham:$(openssl rand -base64 24 | tr -d '/+='),pranjal:$(openssl rand -base64 24 | tr -d '/+=')
EOF
sudo chmod 600 /etc/bunkar/env
sudo cat /etc/bunkar/env | grep ADMIN_KEYS     # copy the founders' keys into your password manager
```
- `HOST=127.0.0.1`: only Caddy on the same machine can reach the server.
- **Never change `BUNKAR_SECRET` later**; it would log everyone out.
- Never set `PG_RESET` on this server.

### B8. Run the server with systemd
```bash
sudo tee /etc/systemd/system/bunkar.service >/dev/null <<'EOF'
[Unit]
Description=BunkarOS server
After=network-online.target postgresql.service
Requires=postgresql.service

[Service]
User=bunkar
Group=bunkar
WorkingDirectory=/srv/bunkar/app/server
EnvironmentFile=/etc/bunkar/env
ExecStart=/usr/bin/node index.mjs
Restart=always
RestartSec=3
MemoryMax=2G
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=/srv/bunkar

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload && sudo systemctl enable --now bunkar
curl -s http://127.0.0.1:8791/api/health      # must answer
journalctl -u bunkar -n 30 --no-pager         # look for errors; a warning that RLS "is not enforced" must NOT appear
```

### B9. HTTPS with Caddy
```bash
sudo apt -y install debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt -y install caddy
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
app.<your-domain> {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8791
    header Strict-Transport-Security "max-age=31536000"
}
EOF
sudo systemctl reload caddy
```
Open `https://app.<your-domain>`. Caddy gets and renews the Let's Encrypt certificate itself (the A record from A6 must already point here).

Without a domain yet: use `:80 { reverse_proxy 127.0.0.1:8791 }` and open `http://<PUBLIC_IP>` for a first look only. The offline app and its install button need HTTPS, so get the domain before partners.

### B10. Nightly backups to Object Storage
```bash
sudo apt -y install rclone
sudo install -d -m 700 -o bunkar -g bunkar /srv/bunkar/backups /srv/bunkar/.config/rclone
sudo -u bunkar tee /srv/bunkar/.config/rclone/rclone.conf >/dev/null <<'EOF'
[oci]
type = s3
provider = Other
access_key_id = <ACCESS_KEY>
secret_access_key = <SECRET_KEY>
endpoint = https://<NAMESPACE>.compat.objectstorage.<REGION_ID>.oraclecloud.com
region = <REGION_ID>
EOF
sudo chmod 600 /srv/bunkar/.config/rclone/rclone.conf
```
`<REGION_ID>` is the region identifier, for example `ap-mumbai-1`, `ap-hyderabad-1` or `ap-singapore-1`.

```bash
sudo tee /srv/bunkar/backup.sh >/dev/null <<'EOF'
#!/bin/bash
set -euo pipefail
source /etc/bunkar/env
f=/srv/bunkar/backups/bunkar-$(date +%F).dump
pg_dump --format=custom --dbname="$DATABASE_URL" --file="$f"
rclone copy "$f" oci:bunkar-backups/daily/
find /srv/bunkar/backups -name '*.dump' -mtime +3 -delete            # keep 3 days on the machine
rclone delete --min-age 14d oci:bunkar-backups/daily/                 # keep 14 days in the bucket
EOF
sudo chown bunkar:bunkar /srv/bunkar/backup.sh && sudo chmod 700 /srv/bunkar/backup.sh
sudo -u bunkar /srv/bunkar/backup.sh && sudo -u bunkar rclone ls oci:bunkar-backups/daily/    # first run, must list a file
echo '30 2 * * * bunkar /srv/bunkar/backup.sh >> /srv/bunkar/backups/backup.log 2>&1' | sudo tee /etc/cron.d/bunkar-backup
```
14 days of dumps fit easily in the 20 GB free while the database is small. Photos are stored in the database, so watch the dump size; shorten the 14 days if it grows.

### B11. Test a restore (required before real partner data)
```bash
sudo -u postgres psql -c "CREATE DATABASE bunkar_restore_test OWNER bunkar;"
f=$(ls -t /srv/bunkar/backups/*.dump | head -1)
sudo -u postgres pg_restore --no-owner --role=bunkar --dbname=bunkar_restore_test "$f"
sudo -u postgres psql -d bunkar_restore_test -c "SELECT count(*) FROM records;"   # must match the live count
sudo -u postgres psql -d bunkar -c "SELECT count(*) FROM records;"
sudo -u postgres psql -c "DROP DATABASE bunkar_restore_test;"
```
Write the date and both counts in WATCHINGLOGS.

### B12. Demo unit and first organisation
```bash
cd /srv/bunkar/app/server
sudo -u bunkar env BASE=https://app.<your-domain> SEED_ADMIN="pranjal:<PRANJAL_KEY>" node seed-demo.mjs
```
It prints the demo unit's code and PIN 1234 for faculty. Then open `https://app.<your-domain>/admin`, sign in with a founder name and key from B7, and create the first real organisation with **New organisation**.

### B13. Health alerts
Free, outside the machine:
- ☰ → Observability → Application Performance Monitoring → create an APM domain (Always Free) → Synthetic monitoring → REST monitor on `https://app.<your-domain>/api/health` every 10 minutes, alert to the founders' emails.
- ☰ → Monitoring → Alarm definitions: CPU above 90% for 15 minutes, and the instance not reporting.

On the machine, a weekly check that the disk isn't filling:
```bash
df -h /        # keep at least 20% free
```

### B14. Deploying an update
```bash
cd /srv/bunkar/app
sudo -u bunkar /srv/bunkar/backup.sh                    # backup first, always
sudo -u bunkar git pull
sudo -u bunkar bash -c 'cd app && npm ci && npm run build && cd ../server && npm ci --omit=dev'
sudo systemctl restart bunkar
curl -s http://127.0.0.1:8791/api/health && journalctl -u bunkar -n 20 --no-pager
```
If the release changes the sync protocol (older apps get HTTP 426), send owners the notice in docs/deploy.md ("Releasing a version that changes the sync protocol") first. `systemctl restart` stops the old process before the new one starts, so the two never run at the same time.
The server applies its own database migrations at start-up. Before an update that includes migrations, also take a boot-volume backup (Instance → Boot volume → Create backup; 5 are free) so the whole machine can be rolled back.

---

## Idle reclaim and the second project
Oracle may reclaim an Always Free machine when, over 7 days, CPU (95th percentile), network and memory are **all** under 20%.
- Memory is the reliable one: Postgres's 3 GB cache (B5), the Node server and a second real project together keep it above 20% (about 2.4 GB).
- Upgrading to Pay As You Go (A2 step 4) removes reclaim completely; usage within the free limits is still not charged, and the budget alert catches any mistake.

A second project on the same machine:
- its own system user, folder, Postgres database and login, never the `bunkar` ones;
- its own systemd service with `MemoryMax` and `CPUQuota` so it can't starve BunkarOS;
- its own site block in the Caddyfile;
- its own backup script.

## Checklist before partners use it
- [ ] HTTPS works on the domain; the app installs on a phone
- [ ] `journalctl -u bunkar` shows no "row-level security is not enforced" warning
- [ ] Founders' keys are saved in a password manager; `/etc/bunkar/env` is mode 600
- [ ] SSH open only to your IP; ports 80/443 open; 5432 closed from outside
- [ ] Nightly backup listed in the bucket; restore test done and logged
- [ ] Health alert received once as a test
- [ ] Budget alert set; Pay As You Go decided
