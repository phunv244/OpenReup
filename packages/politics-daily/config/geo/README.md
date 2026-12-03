# config/geo

- `ne50m-countries.json`: Natural Earth 1:50m admin_0_countries (public domain), đang dùng cho bản đồ video 03/12 (không có bản đồ Biển Đông).
- Bộ góc nhìn Việt Nam `ne_10m_admin_0_countries_vnm` (Natural Earth v5.1.2, public domain, EPSG:4326): KHÔNG nằm trong repo. Đọc từ `geoVnmDir` trong `config/render.json` (`${RESEARCH_DIR}/04-library/natural-earth/ne_10m_admin_0_countries_vnm`) bằng `loadGeoVnm(dir)`; hàm đối chiếu sha256 với `SHA256SUMS.txt` trong thư mục, lệch thì ném `E_GEO_SHA`.
- sha256 `ne_10m_admin_0_countries_vnm.geojson` = `90067c7f246a7e85a5d501b8f3d7367ad2287816c85ebd8d44634600caf26b64` (248 feature; Hoàng Sa 7 phần, Trường Sa 12 phần, đều thuộc VNM; xem `SOURCE.md` cùng thư mục).
- Địa danh Biển Đông chưa có trong `places.json`; thêm khi có bản tin cần tới (cần Designer/Research duyệt tên và tọa độ).
