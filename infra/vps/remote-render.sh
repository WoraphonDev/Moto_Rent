# ฟังก์ชันที่ deploy.sh ส่งไปรันบน VPS (และเทสต์ในเครื่องใช้ตัวเดียวกัน) · source ไฟล์นี้เท่านั้น ไม่รันตรง
# ทุกคำสั่ง compose ของ Moto ใช้ project/ไฟล์ชุดเดียวกันเสมอ: -p moto · --project-directory $APP_DIR
#   · compose.yml (หรือ stdin) + compose.override.yml ถ้ามี · ไม่พึ่ง COMPOSE_FILE/COMPOSE_PROJECT_NAME ใน .env
# ไม่เขียนอะไรเลย ไม่พิมพ์ค่า env (ใช้ --no-interpolate)

moto_files() {
  # $1 = ที่มาของ compose หลัก ("-" = stdin หรือชื่อไฟล์)
  if [ "$1" = - ]; then printf '%s\n' -f -; else printf '%s\n' -f "$APP_DIR/$1"; fi
  if [ -f "$APP_DIR/compose.override.yml" ]; then printf '%s\n' -f "$APP_DIR/compose.override.yml"; fi
}

# render โครงสร้าง (ไม่แทนค่า env) เป็น JSON ออก stdout
moto_render() {
  local src="$1" args=()
  while IFS= read -r a; do args+=("$a"); done < <(moto_files "$src")
  env -u COMPOSE_FILE -u COMPOSE_PROJECT_NAME -u COMPOSE_PROFILES \
    docker compose -p moto --project-directory "$APP_DIR" "${args[@]}" config --no-interpolate --format json
}

moto_sha() { if command -v sha256sum >/dev/null; then sha256sum | cut -d' ' -f1; else shasum -a 256 | cut -d' ' -f1; fi; }
