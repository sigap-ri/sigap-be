-- =====================================================================================================================
-- Buang kolom mati `users.home_area_label`: tidak ada endpoint yang mengisinya, aplikasi tidak menampilkannya, dan
-- design tidak memuatnya (audit dead code 2026-10-18). Area rumah warga sudah diwakili Area Pantau jenis `home`.
-- =====================================================================================================================
alter table app.users drop column if exists home_area_label;
