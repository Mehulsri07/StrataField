mod common;
use common::{input, open_temp};
use strata_db::models::{PipeSegment, StrataLayer, WaterReading};
use strata_db::repo::{self, borewells, layers};
use strata_db::{phone_copy, Database};

/// Two live borewells with layers, pipes and a reading, one recycled borewell, a photo and a file.
fn seeded() -> (tempfile::TempDir, Database, String) {
    let (dir, db) = open_temp();
    let recycled = db
        .with(|c| {
            for code in ["BW-1", "BW-2"] {
                let b = repo::create_with_layers(
                    c,
                    &input(code),
                    &[
                        StrataLayer { start_depth: 0.0, end_depth: 40.0, material: "Clay".into(), ..Default::default() },
                        StrataLayer { start_depth: 40.0, end_depth: 300.0, material: "Sand".into(), ..Default::default() },
                    ],
                    &[PipeSegment { start_depth: 0.0, end_depth: 300.0, pipe_type: "plain".into(), ..Default::default() }],
                )?;
                layers::add_water_reading(
                    c,
                    &b.id,
                    &WaterReading { measured_on: "2026-08-08".into(), static_level: Some(110.0), source: "Typed in".into(), ..Default::default() },
                )?;
                c.execute(
                    "INSERT INTO photos (id, borewell_id, file_path, created_at) VALUES (?1, ?2, 'p.jpg', '2026-08-08')",
                    [format!("ph-{code}"), b.id.clone()],
                )?;
                c.execute(
                    "INSERT INTO files (id, borewell_id, kind, file_path, created_at) VALUES (?1, ?2, 'excel', 'f.xlsx', '2026-08-08')",
                    [format!("f-{code}"), b.id.clone()],
                )?;
            }
            let r = borewells::create(c, &input("BW-RECYCLED"))?;
            borewells::soft_delete(c, &r.id)?;
            Ok(r.id)
        })
        .unwrap();
    (dir, db, recycled)
}

fn count(db: &Database, sql: &str) -> i64 {
    db.with(|c| Ok(c.query_row(sql, [], |r| r.get(0))?))
        .unwrap()
}

fn open_copy(path: &std::path::Path) -> (tempfile::TempDir, Database) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::copy(path, dir.path().join("strata.db")).unwrap();
    let (db, _) = Database::open(dir.path()).unwrap();
    (dir, db)
}

#[test]
fn copy_has_no_photos_files_or_recycled_borewells() {
    let (_dir, db, recycled) = seeded();
    let out = tempfile::tempdir().unwrap();
    let path = phone_copy::make(&db, &out.path().join("phone.db")).unwrap();
    let (_d, copy) = open_copy(&path);
    assert_eq!(count(&copy, "SELECT COUNT(*) FROM photos"), 0);
    assert_eq!(count(&copy, "SELECT COUNT(*) FROM files"), 0);
    assert_eq!(
        count(
            &copy,
            &format!("SELECT COUNT(*) FROM borewells WHERE id = '{recycled}'")
        ),
        0
    );
    // The PC's own database is untouched.
    assert_eq!(count(&db, "SELECT COUNT(*) FROM photos"), 2);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM borewells"), 3);
}

#[test]
fn copy_keeps_everything_else() {
    let (_dir, db, _) = seeded();
    let out = tempfile::tempdir().unwrap();
    let path = phone_copy::make(&db, &out.path().join("phone.db")).unwrap();
    let (_d, copy) = open_copy(&path);
    let live = "WHERE borewell_id IN (SELECT id FROM borewells WHERE deleted_at IS NULL)";
    for (table, filter) in [
        ("borewells", "WHERE deleted_at IS NULL"),
        ("strata_layers", live),
        ("pipe_assemblies", live),
        ("water_readings", live),
    ] {
        let sql = format!("SELECT COUNT(*) FROM {table} {filter}");
        assert_eq!(count(&copy, &sql), count(&db, &sql), "{table}");
    }
    assert_eq!(count(&copy, "SELECT COUNT(*) FROM borewells"), 2);
}

#[test]
fn copy_opens_with_database_open() {
    let (_dir, db, _) = seeded();
    let out = tempfile::tempdir().unwrap();
    let path = phone_copy::make(&db, &out.path().join("phone.db")).unwrap();
    let target = tempfile::tempdir().unwrap();
    phone_copy::install(target.path(), &path).unwrap();
    let (copy, _) = Database::open(target.path()).unwrap();
    assert_eq!(count(&copy, "SELECT COUNT(*) FROM borewells"), 2);
}

#[test]
fn failed_install_keeps_the_old_copy() {
    let (_dir, db, _) = seeded();
    let out = tempfile::tempdir().unwrap();
    let good = phone_copy::make(&db, &out.path().join("phone.db")).unwrap();
    let phone = tempfile::tempdir().unwrap();
    phone_copy::install(phone.path(), &good).unwrap();

    // A download that broke halfway.
    let bytes = std::fs::read(&good).unwrap();
    let broken = out.path().join("broken.db");
    std::fs::write(&broken, &bytes[..bytes.len() / 2]).unwrap();
    assert!(phone_copy::install(phone.path(), &broken).is_err());

    let (old, _) = Database::open(phone.path()).unwrap();
    assert_eq!(count(&old, "SELECT COUNT(*) FROM borewells"), 2);
}
