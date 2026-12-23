mod common;
use common::{input, open_temp};
use strata_db::models::StrataLayer;
use strata_db::repo::{self, borewells, ImportRequest, ImportedBorewell, ImportedPhoto};
use strata_db::{Database, Result};

const ID: &str = "3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b";

/// A phone file with one borewell, one layer and two photos.
fn request(source: &std::path::Path) -> ImportRequest {
    let photo = |name: &str| ImportedPhoto {
        name: name.into(),
        data_base64: "/9j/4AAQ".into(),
    };
    let mut borewell = input("BW-PHONE");
    borewell.id = Some(ID.into());
    ImportRequest {
        file_name: "site.strata-field.json".into(),
        source_path: Some(source.to_string_lossy().into_owned()),
        import_method: Some("manual".into()),
        borewells: vec![ImportedBorewell {
            borewell,
            strata: vec![StrataLayer {
                end_depth: 40.0,
                material: "Clay".into(),
                ..Default::default()
            }],
            notes: vec!["Recorded on the phone (GPS ± 12 m)".into()],
            photos: vec![photo("a.jpg"), photo("b.jpg")],
            ..Default::default()
        }],
        ..Default::default()
    }
}

fn run(db: &Database, req: &ImportRequest) -> Result<repo::ImportResult> {
    db.with_tx(|tx| repo::import_batch(tx, db.data_dir(), req))
}

fn phone_file(dir: &std::path::Path) -> std::path::PathBuf {
    let path = dir.join("site.strata-field.json");
    std::fs::write(&path, "{}").unwrap();
    path
}

#[test]
fn phone_import_keeps_the_phone_id_and_is_manual() {
    let (dir, db) = open_temp();
    let res = run(&db, &request(&phone_file(dir.path()))).unwrap();
    assert_eq!(res.borewell_ids, [ID]);
    let r = db.with(|c| repo::record(c, db.data_dir(), ID)).unwrap();
    assert_eq!(r.borewell.import_method, "manual");
    assert_eq!(r.strata.len(), 1);
    assert_eq!(r.files.len(), 1);
    assert_eq!(r.files[0].kind, "other");
    assert!(std::path::Path::new(&r.files[0].file_path).is_file());
    assert!(r
        .history
        .iter()
        .any(|h| h.summary == "Recorded on the phone (GPS ± 12 m)"));
}

#[test]
fn phone_import_stores_photos() {
    let (dir, db) = open_temp();
    run(&db, &request(&phone_file(dir.path()))).unwrap();
    let r = db.with(|c| repo::record(c, db.data_dir(), ID)).unwrap();
    assert_eq!(r.photos.len(), 2);
    for p in &r.photos {
        assert_eq!(
            std::fs::read(&p.file_path).unwrap(),
            [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]
        );
    }
}

#[test]
fn same_phone_borewell_twice_is_refused_not_duplicated() {
    let (dir, db) = open_temp();
    let req = request(&phone_file(dir.path()));
    run(&db, &req).unwrap();
    let again = run(&db, &req).unwrap_err().to_string();
    assert!(
        again.contains("This borewell from the phone is already in StrataField."),
        "{again}"
    );
    // In the Recycle bin it still counts as here.
    db.with(|c| borewells::soft_delete(c, ID)).unwrap();
    assert!(run(&db, &req).is_err());
    let known = db
        .with(|c| borewells::existing(c, &[ID.into(), "not-here".into()]))
        .unwrap();
    assert_eq!(known, [ID]);
    let count: i64 = db
        .with(|c| Ok(c.query_row("SELECT COUNT(*) FROM borewells", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(count, 1);
}

#[test]
fn a_bad_phone_id_or_photo_is_refused() {
    let (dir, db) = open_temp();
    let mut bad_id = request(&phone_file(dir.path()));
    bad_id.borewells[0].borewell.id = Some("../x".into());
    assert!(run(&db, &bad_id).is_err());
    let mut bad_photo = request(&phone_file(dir.path()));
    bad_photo.borewells[0].photos[0].data_base64 = "not base64!".into();
    assert!(run(&db, &bad_photo).is_err());
    assert_eq!(db.with(borewells::count_active).unwrap(), 0);
}

#[test]
fn excel_import_is_unchanged() {
    let (_dir, db) = open_temp();
    let req = ImportRequest {
        file_name: "log.xlsx".into(),
        borewells: vec![ImportedBorewell {
            borewell: input("BW-XL"),
            ..Default::default()
        }],
        ..Default::default()
    };
    let res = run(&db, &req).unwrap();
    let b = db
        .with(|c| borewells::get(c, &res.borewell_ids[0]))
        .unwrap();
    assert_eq!(b.import_method, "excel");
    assert_ne!(b.id, ID);
}
