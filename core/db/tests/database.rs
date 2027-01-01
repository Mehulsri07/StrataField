mod common;

use common::{input, open_temp};
use rusqlite::Connection;
use strata_db::models::{Material, PipeSegment, SearchFilters, Section, StrataLayer, WaterReading};
use strata_db::repo::{
    self, attachments, borewells, layers, materials, misc, projects, ImportRequest,
    ImportedBorewell,
};
use strata_db::{schema, Database, DbError};

#[test]
fn new_database_is_created_at_the_latest_schema_with_default_materials() {
    let dir = tempfile::tempdir().unwrap();
    let (db, report) = Database::open(dir.path()).unwrap();
    assert!(report.created);
    assert_eq!(report.previous_version, 0);
    assert_eq!(report.schema_version, schema::LATEST_VERSION);
    let mats = db.with(materials::list).unwrap();
    assert_eq!(mats.len(), 16, "core/materials.json has 16 materials");
    for id in [
        "clay_kankar",
        "sandy_kankar",
        "rock",
        "boulder",
        "not_recorded",
    ] {
        assert!(mats.iter().any(|m| m.id == id), "missing {id}");
    }
    let journal: String = db
        .with(|c| Ok(c.query_row("PRAGMA journal_mode", [], |r| r.get(0))?))
        .unwrap();
    assert_eq!(journal, "wal");
}

#[test]
fn a_database_from_before_pumps_is_upgraded_and_keeps_its_borewells() {
    let dir = tempfile::tempdir().unwrap();
    {
        let (db, _) = Database::open(dir.path()).unwrap();
        db.with_tx(|tx| borewells::create(tx, &input("BW-OLD")))
            .unwrap();
        // Put the file back to how version 1 left it.
        db.with(|c| {
            for col in [
                "pump_type",
                "pump_model",
                "pump_hp",
                "pump_lowering",
                "pump_make",
                "pump_phase",
                "column_pipe_dia",
                "column_pipe_material",
                "owner_phone",
                "tubewell_type",
            ] {
                c.execute_batch(&format!("ALTER TABLE borewells DROP COLUMN {col}"))?;
            }
            Ok(c.execute_batch("PRAGMA user_version = 1")?)
        })
        .unwrap();
    }
    let (db, report) = Database::open(dir.path()).unwrap();
    assert_eq!(report.previous_version, 1);
    assert_eq!(report.schema_version, schema::LATEST_VERSION);
    assert!(
        report.upgrade_backup.is_some(),
        "a backup is made before upgrading"
    );
    let old = db
        .with(|c| borewells::search(c, &SearchFilters::default()))
        .unwrap();
    assert_eq!(old[0].borewell.borewell_id, "BW-OLD");
    assert_eq!(
        (old[0].borewell.pump_model.as_str(), old[0].borewell.pump_hp),
        ("", None)
    );
    assert_eq!(old[0].borewell.tubewell_type, "pump");

    let mut with_pump = input("BW-NEW");
    with_pump.pump_type = "Borewell submersible".into();
    with_pump.pump_make = "KSB".into();
    with_pump.pump_model = " 12C/17 ".into();
    with_pump.pump_hp = Some(5.0);
    with_pump.pump_lowering = Some(220.0);
    with_pump.pump_phase = "Three phase".into();
    with_pump.column_pipe_dia = Some(2.0);
    with_pump.column_pipe_material = "MS".into();
    with_pump.owner_phone = " 98390 12345 ".into();
    let saved = db.with_tx(|tx| borewells::create(tx, &with_pump)).unwrap();
    assert_eq!(
        (saved.pump_make.as_str(), saved.pump_model.as_str()),
        ("KSB", "12C/17")
    );
    assert_eq!(
        (saved.pump_hp, saved.pump_lowering),
        (Some(5.0), Some(220.0))
    );
    assert_eq!(
        (
            saved.pump_phase.as_str(),
            saved.column_pipe_dia,
            saved.column_pipe_material.as_str()
        ),
        ("Three phase", Some(2.0), "MS")
    );
    assert_eq!(saved.owner_phone, "98390 12345");
    // Found by the number as typed, or as digits alone.
    for query in ["98390 12345", "9839012345", "12345"] {
        let found = db
            .with(|c| {
                borewells::search(
                    c,
                    &SearchFilters {
                        query: query.into(),
                        ..Default::default()
                    },
                )
            })
            .unwrap();
        assert_eq!(found.len(), 1, "{query}");
        assert_eq!(found[0].borewell.borewell_id, "BW-NEW");
    }
    with_pump.pump_hp = Some(-1.0);
    assert!(db
        .with_tx(|tx| borewells::update(tx, &saved.id, &with_pump))
        .is_err());
}

#[test]
fn a_rainwater_tubewell_stays_one_when_an_edit_does_not_say() {
    let (_dir, db) = open_temp();
    let mut b = input("BW-RAIN");
    b.tubewell_type = Some("rainwater".into());
    let saved = db.with_tx(|tx| borewells::create(tx, &b)).unwrap();
    assert_eq!(saved.tubewell_type, "rainwater");
    b.tubewell_type = None;
    let edited = db
        .with_tx(|tx| borewells::update(tx, &saved.id, &b))
        .unwrap();
    assert_eq!(edited.tubewell_type, "rainwater");
}

#[test]
fn reopening_is_idempotent_and_keeps_data() {
    let dir = tempfile::tempdir().unwrap();
    {
        let (db, _) = Database::open(dir.path()).unwrap();
        db.with_tx(|tx| borewells::create(tx, &input("BW-1")))
            .unwrap();
    }
    let (db, report) = Database::open(dir.path()).unwrap();
    assert!(!report.created);
    assert_eq!(report.previous_version, schema::LATEST_VERSION);
    assert!(
        report.upgrade_backup.is_none(),
        "no backup when nothing is upgraded"
    );
    assert_eq!(db.with(borewells::count_active).unwrap(), 1);
    assert_eq!(
        db.with(materials::list).unwrap().len(),
        16,
        "seeding twice adds nothing"
    );
}

#[test]
fn a_database_from_a_newer_version_is_refused_and_left_untouched() {
    let dir = tempfile::tempdir().unwrap();
    drop(Database::open(dir.path()).unwrap());
    let path = dir.path().join("strata.db");
    Connection::open(&path)
        .unwrap()
        .execute_batch(&format!(
            "PRAGMA user_version = {}",
            schema::LATEST_VERSION + 1
        ))
        .unwrap();

    match Database::open(dir.path()) {
        Err(DbError::NewerSchema { found, supported }) => {
            assert_eq!(found, schema::LATEST_VERSION + 1);
            assert_eq!(supported, schema::LATEST_VERSION);
        }
        other => panic!("expected NewerSchema, got {:?}", other.map(|_| ())),
    }
    let v: i64 = Connection::open(&path)
        .unwrap()
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(v, schema::LATEST_VERSION + 1);
}

#[test]
fn another_connection_writing_changes_data_version() {
    let (dir, db) = open_temp();
    let before = db.data_version().unwrap();
    // A second app writing to the same file.
    let other = Connection::open(dir.path().join("strata.db")).unwrap();
    other
        .execute("INSERT INTO settings (key, value) VALUES ('x', '1')", [])
        .unwrap();
    assert_ne!(db.data_version().unwrap(), before);
}

#[test]
fn borewell_lifecycle_create_edit_recycle_restore_purge_with_history() {
    let (_dir, db) = open_temp();
    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-1")))
        .unwrap();
    assert_eq!(b.project, "Zone 1 · Old City");
    assert_eq!(
        b.location_source, "typed",
        "coordinates without a source are recorded as typed"
    );
    assert_eq!(b.import_method, "manual");

    let mut edit = input("BW-1");
    edit.owner_name = "New Owner".into();
    edit.project = "zone 1 · old city".into(); // same project, different case
    let edited = db
        .with_tx(|tx| borewells::update(tx, &b.id, &edit))
        .unwrap();
    assert_eq!(edited.owner_name, "New Owner");
    assert_eq!(
        edited.project_id, b.project_id,
        "project names match case-insensitively"
    );
    assert_eq!(db.with(projects::list).unwrap().len(), 1);

    db.with_tx(|tx| borewells::soft_delete(tx, &b.id)).unwrap();
    assert_eq!(
        db.with(|c| borewells::search(c, &SearchFilters::default()))
            .unwrap()
            .len(),
        0
    );
    let bin = SearchFilters {
        show_deleted: true,
        ..Default::default()
    };
    assert_eq!(db.with(|c| borewells::search(c, &bin)).unwrap().len(), 1);

    db.with_tx(|tx| borewells::restore(tx, &b.id)).unwrap();
    let err = db
        .with_tx(|tx| borewells::delete_permanently(tx, &b.id))
        .unwrap_err();
    assert!(
        err.to_string().contains("Recycle bin"),
        "active records cannot be purged: {err}"
    );

    db.with_tx(|tx| borewells::soft_delete(tx, &b.id)).unwrap();
    db.with_tx(|tx| borewells::delete_permanently(tx, &b.id))
        .unwrap();
    assert!(matches!(
        db.with(|c| borewells::get(c, &b.id)),
        Err(DbError::NotFound(_))
    ));

    let actions: Vec<String> = db
        .with(|c| misc::history_for(c, "borewell", &b.id))
        .unwrap()
        .into_iter()
        .map(|h| h.action)
        .collect();
    assert_eq!(
        actions,
        ["purge", "delete", "restore", "delete", "update", "create"]
    );
}

#[test]
fn invalid_borewell_input_is_refused_with_a_plain_message() {
    let (_dir, db) = open_temp();
    let mut bad = input("");
    assert!(db
        .with_tx(|tx| borewells::create(tx, &bad))
        .unwrap_err()
        .to_string()
        .contains("borewell ID"));
    bad = input("BW-9");
    bad.longitude = None;
    assert!(db
        .with_tx(|tx| borewells::create(tx, &bad))
        .unwrap_err()
        .to_string()
        .contains("both latitude and longitude"));
    bad = input("BW-9");
    bad.total_depth = Some(-5.0);
    assert!(db
        .with_tx(|tx| borewells::create(tx, &bad))
        .unwrap_err()
        .to_string()
        .contains("cannot be negative"));
}

#[test]
fn search_filters_combine() {
    let (_dir, db) = open_temp();
    let mut a = input("BW-A");
    a.area = "Chinhat".into();
    a.water_level = Some(46.0);
    a.total_depth = Some(200.0);
    let mut b = input("BW-B");
    b.latitude = None;
    b.longitude = None;
    let (a, _b) = db
        .with_tx(|tx| Ok((borewells::create(tx, &a)?, borewells::create(tx, &b)?)))
        .unwrap();
    db.with_tx(|tx| layers::replace_strata(tx, &a.id, &[layer(0.0, 30.0, "kankar")]))
        .unwrap();

    let find = |f: SearchFilters| {
        db.with(|c| borewells::search(c, &f))
            .unwrap()
            .into_iter()
            .map(|i| i.borewell.borewell_id)
            .collect::<Vec<_>>()
    };
    assert_eq!(
        find(SearchFilters {
            query: "chinhat".into(),
            ..Default::default()
        }),
        ["BW-A"]
    );
    assert_eq!(
        find(SearchFilters {
            query: "BW-B".into(),
            ..Default::default()
        }),
        ["BW-B"]
    );
    assert_eq!(
        find(SearchFilters {
            max_water_level: Some(60.0),
            ..Default::default()
        }),
        ["BW-A"]
    );
    assert_eq!(
        find(SearchFilters {
            min_depth: Some(250.0),
            ..Default::default()
        }),
        ["BW-B"]
    );
    assert_eq!(
        find(SearchFilters {
            no_location: true,
            ..Default::default()
        }),
        ["BW-B"]
    );
    assert_eq!(
        find(SearchFilters {
            material_id: Some("kankar".into()),
            ..Default::default()
        }),
        ["BW-A"]
    );
    assert_eq!(
        find(SearchFilters {
            query: "100%".into(),
            ..Default::default()
        })
        .len(),
        0,
        "% is matched literally"
    );
    let items = db
        .with(|c| {
            borewells::search(
                c,
                &SearchFilters {
                    query: "BW-A".into(),
                    ..Default::default()
                },
            )
        })
        .unwrap();
    assert_eq!(
        items[0].strata.len(),
        1,
        "list rows carry their layers for the strip"
    );
}

fn layer(start: f64, end: f64, material_id: &str) -> StrataLayer {
    StrataLayer {
        start_depth: start,
        end_depth: end,
        material_id: Some(material_id.into()),
        ..Default::default()
    }
}

#[test]
fn a_list_carries_each_borewells_own_layers_in_depth_order() {
    let (_dir, db) = open_temp();
    let [a, b, bare] = ["BW-A", "BW-B", "BW-BARE"].map(|code| {
        db.with_tx(|tx| borewells::create(tx, &input(code)))
            .unwrap()
    });
    // Saved deepest first, and the two borewells' layers overlap in depth.
    db.with_tx(|tx| {
        layers::replace_strata(
            tx,
            &a.id,
            &[
                layer(60.0, 90.0, "coarse_sand"),
                layer(0.0, 40.0, "clay_kankar"),
                layer(40.0, 60.0, "kankar"),
            ],
        )?;
        layers::replace_strata(
            tx,
            &b.id,
            &[layer(20.0, 50.0, "kankar"), layer(0.0, 20.0, "clay_kankar")],
        )
    })
    .unwrap();

    let depths = |f: SearchFilters| {
        db.with(|c| borewells::search(c, &f))
            .unwrap()
            .into_iter()
            .map(|i| {
                assert!(i.strata.iter().all(|l| l.borewell_id == i.borewell.id));
                assert_eq!(
                    i.strata,
                    db.with(|c| layers::strata_for(c, &i.borewell.id)).unwrap()
                );
                let starts = i.strata.iter().map(|l| l.start_depth).collect::<Vec<_>>();
                (i.borewell.id, starts)
            })
            .collect::<std::collections::HashMap<_, _>>()
    };
    let all = depths(SearchFilters::default());
    assert_eq!(all[&a.id], [0.0, 40.0, 60.0]);
    assert_eq!(all[&b.id], [0.0, 20.0]);
    assert!(all[&bare.id].is_empty());
    // A filter picks borewells; the ones it picks still come with every layer.
    let sandy = depths(SearchFilters {
        material_id: Some("coarse_sand".into()),
        ..Default::default()
    });
    assert_eq!(sandy.len(), 1);
    assert_eq!(sandy[&a.id], [0.0, 40.0, 60.0]);
}

#[test]
fn saving_layers_fills_details_from_the_material_library_and_allows_not_recorded_gaps() {
    let (_dir, db) = open_temp();
    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-1")))
        .unwrap();
    let saved = db
        .with_tx(|tx| {
            layers::replace_strata(
                tx,
                &b.id,
                &[
                    layer(0.0, 40.0, "clay_kankar"),
                    layer(40.0, 60.0, "not_recorded"),
                    layer(60.0, 90.0, "coarse_sand"),
                ],
            )
        })
        .unwrap();
    assert_eq!(saved[0].material, "Clay Kankar");
    assert_eq!(saved[1].material, "Not recorded");
    assert_eq!(saved[1].pattern, "unrecorded");
    assert!(!saved[2].color.is_empty());

    // Saving again replaces rather than appends.
    let saved = db
        .with_tx(|tx| layers::replace_strata(tx, &b.id, &[layer(0.0, 90.0, "clay")]))
        .unwrap();
    assert_eq!(saved.len(), 1);

    let err = db
        .with_tx(|tx| layers::replace_strata(tx, &b.id, &[layer(50.0, 40.0, "clay")]))
        .unwrap_err();
    assert!(err.to_string().contains("not deeper"), "{err}");
    assert_eq!(
        db.with(|c| layers::strata_for(c, &b.id)).unwrap().len(),
        1,
        "a rejected save changes nothing"
    );
}

#[test]
fn pipes_and_water_readings() {
    let (_dir, db) = open_temp();
    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-1")))
        .unwrap();
    let pipe = |s: f64, e: f64, t: &str| PipeSegment {
        start_depth: s,
        end_depth: e,
        pipe_type: t.into(),
        ..Default::default()
    };
    let saved = db
        .with_tx(|tx| {
            layers::replace_pipes(
                tx,
                &b.id,
                &[pipe(0.0, 100.0, "plain"), pipe(100.0, 140.0, "slotted")],
            )
        })
        .unwrap();
    assert_eq!(saved.len(), 2);
    assert!(db
        .with_tx(|tx| layers::replace_pipes(tx, &b.id, &[pipe(0.0, 10.0, "copper")]))
        .is_err());

    let reading = |d: &str, s: f64| WaterReading {
        measured_on: d.into(),
        static_level: Some(s),
        ..Default::default()
    };
    db.with_tx(|tx| layers::add_water_reading(tx, &b.id, &reading("2026-09-01", 104.0)))
        .unwrap();
    let newest = db
        .with_tx(|tx| layers::add_water_reading(tx, &b.id, &reading("2026-10-01", 118.0)))
        .unwrap();
    db.with_tx(|tx| layers::add_water_reading(tx, &b.id, &reading("2026-08-20", 99.0)))
        .unwrap();
    assert_eq!(
        db.with(|c| borewells::get(c, &b.id)).unwrap().water_level,
        Some(118.0),
        "current level follows the newest reading"
    );

    db.with_tx(|tx| layers::delete_water_reading(tx, &newest.id))
        .unwrap();
    assert_eq!(
        db.with(|c| borewells::get(c, &b.id)).unwrap().water_level,
        Some(104.0)
    );
    assert_eq!(
        db.with(|c| layers::water_for(c, &b.id)).unwrap().len(),
        3,
        "the level recorded with the borewell is kept as a reading"
    );
}

fn levels(db: &strata_db::Database, id: &str) -> Vec<(String, Option<f64>)> {
    let mut v: Vec<_> = db
        .with(|c| layers::water_for(c, id))
        .unwrap()
        .into_iter()
        .map(|r| (r.measured_on, r.static_level))
        .collect();
    v.sort_by(|a, b| a.0.cmp(&b.0));
    v
}

#[test]
fn the_first_later_reading_keeps_the_level_recorded_with_the_borewell() {
    let (_dir, db) = open_temp();
    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-W1")))
        .unwrap();
    let later = WaterReading {
        measured_on: "2027-08-01".into(),
        static_level: Some(125.0),
        ..Default::default()
    };
    db.with_tx(|tx| layers::add_water_reading(tx, &b.id, &later))
        .unwrap();
    assert_eq!(
        levels(&db, &b.id),
        vec![
            ("2026-08-08".into(), Some(110.0)),
            ("2027-08-01".into(), Some(125.0))
        ]
    );
    assert_eq!(
        db.with(|c| borewells::get(c, &b.id)).unwrap().water_level,
        Some(125.0)
    );

    // A second reading does not copy the borewell's (now current) level again.
    let next = WaterReading {
        measured_on: "2028-08-01".into(),
        ..later
    };
    db.with_tx(|tx| layers::add_water_reading(tx, &b.id, &next))
        .unwrap();
    assert_eq!(levels(&db, &b.id).len(), 3);
}

#[test]
fn a_reading_on_the_borewells_own_date_is_not_doubled() {
    let (_dir, db) = open_temp();
    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-W2")))
        .unwrap();
    let same_day = WaterReading {
        measured_on: "2026-08-08".into(),
        static_level: Some(112.0),
        ..Default::default()
    };
    db.with_tx(|tx| layers::add_water_reading(tx, &b.id, &same_day))
        .unwrap();
    assert_eq!(levels(&db, &b.id), vec![("2026-08-08".into(), Some(112.0))]);
}

#[test]
fn upgrading_turns_a_borewells_own_water_level_into_its_first_reading() {
    let dir = tempfile::tempdir().unwrap();
    let (plain, with_reading, no_level) = {
        let (db, _) = Database::open(dir.path()).unwrap();
        let plain = db
            .with_tx(|tx| borewells::create(tx, &input("BW-M1")))
            .unwrap();
        let with_reading = db
            .with_tx(|tx| borewells::create(tx, &input("BW-M2")))
            .unwrap();
        let mut dry = input("BW-M3");
        dry.water_level = None;
        let no_level = db.with_tx(|tx| borewells::create(tx, &dry)).unwrap();
        db.with(|c| {
            c.execute(
                "INSERT INTO water_readings (id, borewell_id, measured_on, static_level) VALUES ('w1', ?1, '2027-01-01', 120)",
                [&with_reading.id],
            )?;
            // Back to version 4: without the columns later versions add.
            Ok(c.execute_batch(
                "ALTER TABLE borewells DROP COLUMN owner_phone; ALTER TABLE borewells DROP COLUMN tubewell_type; PRAGMA user_version = 4",
            )?)
        })
        .unwrap();
        (plain.id, with_reading.id, no_level.id)
    };
    let (db, report) = Database::open(dir.path()).unwrap();
    assert_eq!(report.previous_version, 4);
    assert_eq!(
        levels(&db, &plain),
        vec![("2026-08-08".into(), Some(110.0))]
    );
    assert_eq!(
        levels(&db, &with_reading),
        vec![("2027-01-01".into(), Some(120.0))]
    );
    assert!(levels(&db, &no_level).is_empty());

    // Running the same step again adds nothing.
    db.with(|c| Ok(c.execute_batch(schema::MIGRATIONS[4])?))
        .unwrap();
    assert_eq!(levels(&db, &plain).len(), 1);
}

#[test]
fn custom_materials_can_be_added_but_built_in_and_used_ones_cannot_be_deleted() {
    let (_dir, db) = open_temp();
    let murrum = db
        .with_tx(|tx| {
            materials::create(
                tx,
                &Material {
                    id: String::new(),
                    name: "Murrum".into(),
                    color: "#B5651D".into(),
                    pattern: "dots".into(),
                    is_custom: true,
                    lithology_class: None,
                    lithology_family: Some("OTHER".into()),
                },
            )
        })
        .unwrap();
    assert!(murrum.id.starts_with("custom_"));
    assert!(db
        .with_tx(|tx| materials::create(
            tx,
            &Material {
                id: String::new(),
                ..murrum.clone()
            }
        ))
        .unwrap_err()
        .to_string()
        .contains("already exists"));
    assert!(db
        .with_tx(|tx| materials::delete(tx, "clay"))
        .unwrap_err()
        .to_string()
        .contains("Built-in"));

    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-1")))
        .unwrap();
    db.with_tx(|tx| layers::replace_strata(tx, &b.id, &[layer(0.0, 10.0, &murrum.id)]))
        .unwrap();
    assert!(db
        .with_tx(|tx| materials::delete(tx, &murrum.id))
        .unwrap_err()
        .to_string()
        .contains("used by 1"));

    // Renaming updates layers that use it.
    db.with_tx(|tx| {
        materials::update(
            tx,
            &Material {
                name: "Moorum".into(),
                ..murrum.clone()
            },
        )
    })
    .unwrap();
    assert_eq!(
        db.with(|c| layers::strata_for(c, &b.id)).unwrap()[0].material,
        "Moorum"
    );
}

#[test]
fn photos_and_files_are_copied_into_the_data_folder_and_removed_with_their_record() {
    let (dir, db) = open_temp();
    let src_dir = tempfile::tempdir().unwrap();
    let photo_src = src_dir.path().join("IMG_1042.JPG");
    std::fs::write(&photo_src, b"jpeg bytes").unwrap();
    let pdf_src = src_dir.path().join("report.pdf");
    std::fs::write(&pdf_src, b"%PDF").unwrap();

    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-1")))
        .unwrap();
    let photo = db
        .with_tx(|tx| {
            attachments::add_photo(
                tx,
                dir.path(),
                &b.id,
                attachments::NewPhoto {
                    source: &photo_src,
                    capture_date: None,
                    latitude: None,
                    longitude: None,
                    caption: "Rig".into(),
                },
            )
        })
        .unwrap();
    let file = db
        .with_tx(|tx| attachments::add_file(tx, dir.path(), &b.id, &pdf_src))
        .unwrap();
    assert!(
        photo.file_path.starts_with(dir.path().to_str().unwrap()),
        "stored inside the data folder"
    );
    assert!(photo.file_path.ends_with(".jpg"));
    assert_eq!(file.kind, "pdf");
    assert_eq!(file.original_name, "report.pdf");
    assert!(std::path::Path::new(&photo.file_path).exists());

    db.with_tx(|tx| attachments::remove(tx, dir.path(), "photos", &photo.id))
        .unwrap();
    assert!(
        !std::path::Path::new(&photo.file_path).exists(),
        "managed file moved out of the attachments folder"
    );
    assert_eq!(
        parked_files(dir.path()),
        1,
        "kept aside so an older backup can bring it back"
    );
    assert!(photo_src.exists(), "the user's original is never touched");

    let record = db.with(|c| repo::record(c, dir.path(), &b.id)).unwrap();
    assert_eq!((record.photos.len(), record.files.len()), (0, 1));
}

#[test]
fn an_excel_import_is_saved_as_one_batch_or_not_at_all() {
    let (dir, db) = open_temp();
    let good = ImportedBorewell {
        borewell: input("BW-X1"),
        strata: vec![layer(0.0, 20.0, "clay")],
        pipes: vec![],
        notes: vec![],
        photos: vec![],
    };
    let mut bad_input = input("");
    bad_input.owner_name = "No ID".into();
    let bad = ImportedBorewell {
        borewell: bad_input,
        ..Default::default()
    };

    let req = ImportRequest {
        file_name: "logs.xlsx".into(),
        borewells: vec![good.clone(), bad],
        ..Default::default()
    };
    let err = db
        .with_tx(|tx| repo::import_batch(tx, dir.path(), &req))
        .unwrap_err();
    assert!(err.to_string().contains("Borewell 2 in the file"), "{err}");
    assert_eq!(
        db.with(borewells::count_active).unwrap(),
        0,
        "nothing saved when one borewell fails"
    );

    let req = ImportRequest {
        file_name: "logs.xlsx".into(),
        unrecognised_names: vec!["murrum".into()],
        borewells: vec![good],
        ..Default::default()
    };
    let result = db
        .with_tx(|tx| repo::import_batch(tx, dir.path(), &req))
        .unwrap();
    let b = db
        .with(|c| borewells::get(c, &result.borewell_ids[0]))
        .unwrap();
    assert_eq!(b.import_method, "excel");
    assert_eq!(b.import_batch_id.as_deref(), Some(result.batch_id.as_str()));
    assert_eq!(db.with(|c| layers::strata_for(c, &b.id)).unwrap().len(), 1);
}

#[test]
fn a_new_borewell_is_saved_with_its_layers_and_pipes_or_not_at_all() {
    let (_dir, db) = open_temp();
    let pipe = PipeSegment {
        start_depth: 0.0,
        end_depth: 20.0,
        pipe_type: "plain".into(),
        ..Default::default()
    };
    // The second layer ends above where it starts, so it is refused.
    let layers_with_a_bad_one = [layer(0.0, 20.0, "clay"), layer(40.0, 30.0, "clay")];
    let err = db
        .with_tx(|tx| {
            repo::create_with_layers(
                tx,
                &input("BW-N1"),
                &layers_with_a_bad_one,
                std::slice::from_ref(&pipe),
            )
        })
        .unwrap_err();
    assert!(err.to_string().contains("Layer 2"), "{err}");
    assert_eq!(
        db.with(borewells::count_active).unwrap(),
        0,
        "no borewell is left behind when one of its layers is refused"
    );

    let b = db
        .with_tx(|tx| {
            repo::create_with_layers(
                tx,
                &input("BW-N1"),
                &[layer(0.0, 20.0, "clay")],
                std::slice::from_ref(&pipe),
            )
        })
        .unwrap();
    assert_eq!(db.with(borewells::count_active).unwrap(), 1);
    assert_eq!(db.with(|c| layers::strata_for(c, &b.id)).unwrap().len(), 1);
    assert_eq!(db.with(|c| layers::pipes_for(c, &b.id)).unwrap().len(), 1);
}

#[test]
fn sections_round_trip() {
    let (_dir, db) = open_temp();
    let s = db
        .with(|c| {
            misc::save_section(
                c,
                &Section {
                    id: String::new(),
                    name: "A–A′ North to south".into(),
                    line: vec![[26.936, 80.922], [26.769, 80.947]],
                    corridor_half_km: 2.0,
                    settings: serde_json::json!({ "showWater": true }),
                    created_at: String::new(),
                    updated_at: String::new(),
                },
            )
        })
        .unwrap();
    let listed = db.with(misc::list_sections).unwrap();
    assert_eq!(listed, vec![s.clone()]);
    assert!(db
        .with(|c| misc::save_section(
            c,
            &Section {
                line: vec![[1.0, 2.0]],
                ..s.clone()
            }
        ))
        .is_err());
}

#[test]
fn unlinked_soil_names_can_be_linked_to_a_soil_type_in_one_go() {
    let (_dir, db) = open_temp();
    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-1")))
        .unwrap();
    let named = |start: f64, end: f64, name: &str| StrataLayer {
        start_depth: start,
        end_depth: end,
        material: name.into(),
        ..Default::default()
    };
    db.with_tx(|tx| {
        layers::replace_strata(
            tx,
            &b.id,
            &[
                named(0.0, 10.0, "Murrum"),
                named(10.0, 20.0, "murrum "),
                layer(20.0, 30.0, "clay"),
            ],
        )
    })
    .unwrap();
    assert_eq!(
        db.with(materials::unlinked_names).unwrap(),
        vec![("Murrum".to_string(), 2)]
    );

    let changed = db
        .with_tx(|tx| materials::link_name(tx, "MURRUM", "kankar"))
        .unwrap();
    assert_eq!(changed, 2);
    assert!(db.with(materials::unlinked_names).unwrap().is_empty());
    let after = db.with(|c| layers::strata_for(c, &b.id)).unwrap();
    assert!(after
        .iter()
        .take(2)
        .all(|l| l.material_id.as_deref() == Some("kankar") && l.material == "Kankar"));
    let history = db
        .with(|c| misc::history_for(c, "borewell", &b.id))
        .unwrap();
    assert!(
        history[0].summary.contains("set to Kankar"),
        "{}",
        history[0].summary
    );
}

/// Number of removed photos and files waiting in the holding folder.
fn parked_files(data_dir: &std::path::Path) -> usize {
    fn count(p: &std::path::Path) -> usize {
        std::fs::read_dir(p).map_or(0, |rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| {
                    if e.path().is_dir() {
                        count(&e.path())
                    } else {
                        1
                    }
                })
                .sum()
        })
    }
    count(&data_dir.join(attachments::PARKED_DIR))
}

#[test]
fn an_imported_excel_file_is_kept_under_every_borewell_it_created() {
    let (dir, db) = open_temp();
    let src_dir = tempfile::tempdir().unwrap();
    let workbook = src_dir.path().join("Field logs.xlsx");
    std::fs::write(&workbook, b"PK workbook bytes").unwrap();
    let one = |id: &str| ImportedBorewell {
        borewell: input(id),
        strata: vec![layer(0.0, 20.0, "clay")],
        pipes: vec![],
        notes: vec![],
        photos: vec![],
    };
    let req = ImportRequest {
        file_name: "Field logs.xlsx".into(),
        source_path: Some(workbook.to_string_lossy().into_owned()),
        borewells: vec![one("BW-A"), one("BW-B")],
        ..Default::default()
    };
    let result = db
        .with_tx(|tx| repo::import_batch(tx, dir.path(), &req))
        .unwrap();
    let files: Vec<_> = result
        .borewell_ids
        .iter()
        .map(|id| db.with(|c| repo::record(c, dir.path(), id)).unwrap().files)
        .collect();
    for f in &files {
        assert_eq!(f.len(), 1);
        assert_eq!(
            (f[0].kind.as_str(), f[0].original_name.as_str()),
            ("excel", "Field logs.xlsx")
        );
        assert!(std::path::Path::new(&f[0].file_path).is_file());
    }
    assert_eq!(
        files[0][0].file_path, files[1][0].file_path,
        "one shared copy"
    );

    // Removing it from one borewell leaves the shared original in place for the other.
    db.with_tx(|tx| attachments::remove(tx, dir.path(), "files", &files[0][0].id))
        .unwrap();
    assert!(std::path::Path::new(&files[1][0].file_path).is_file());
    assert_eq!(parked_files(dir.path()), 0);
}

#[test]
fn restoring_a_backup_brings_back_photos_of_a_borewell_deleted_for_good() {
    use strata_db::backup::{self, BackupReason};
    let (dir, db) = open_temp();
    let src_dir = tempfile::tempdir().unwrap();
    let photo_src = src_dir.path().join("site.jpg");
    std::fs::write(&photo_src, b"jpeg bytes").unwrap();
    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-1")))
        .unwrap();
    let photo = db
        .with_tx(|tx| {
            attachments::add_photo(
                tx,
                dir.path(),
                &b.id,
                attachments::NewPhoto {
                    source: &photo_src,
                    capture_date: None,
                    latitude: None,
                    longitude: None,
                    caption: String::new(),
                },
            )
        })
        .unwrap();
    let before = db
        .with(|c| backup::create(c, &db.backups_dir(), BackupReason::Manual))
        .unwrap();

    // Delete for good, the way the app does it.
    db.with_tx(|tx| borewells::soft_delete(tx, &b.id)).unwrap();
    db.with_tx(|tx| {
        for p in borewells::delete_permanently(tx, &b.id)? {
            attachments::release_file(tx, dir.path(), &p)?;
        }
        Ok(())
    })
    .unwrap();
    assert!(!std::path::Path::new(&photo.file_path).exists());
    assert_eq!(parked_files(dir.path()), 1);

    backup::restore(&db, std::path::Path::new(&before.path)).unwrap();
    let record = db.with(|c| repo::record(c, dir.path(), &b.id)).unwrap();
    assert_eq!(record.photos.len(), 1);
    assert!(
        std::path::Path::new(&record.photos[0].file_path).is_file(),
        "the photo file is back"
    );
    assert_eq!(parked_files(dir.path()), 0);

    // Once no kept backup is older than the removal, removed files are cleaned up for real.
    db.with_tx(|tx| borewells::soft_delete(tx, &b.id)).unwrap();
    db.with_tx(|tx| {
        for p in borewells::delete_permanently(tx, &b.id)? {
            attachments::release_file(tx, dir.path(), &p)?;
        }
        Ok(())
    })
    .unwrap();
    assert_eq!(parked_files(dir.path()), 1);
    for old in backup::list(&db.backups_dir()).unwrap() {
        std::fs::remove_file(old.path).unwrap();
    }
    std::thread::sleep(std::time::Duration::from_millis(1100)); // backup names have one-second stamps
    db.with(|c| backup::create(c, &db.backups_dir(), BackupReason::Manual))
        .unwrap();
    assert_eq!(parked_files(dir.path()), 0);
}

#[test]
fn paths_from_damaged_or_tampered_data_never_reach_outside_the_attachments_folder() {
    let (dir, db) = open_temp();
    // A file next to the data folder that a tampered record points at.
    let outside = dir
        .path()
        .parent()
        .unwrap()
        .join(format!("keep-me-{}.txt", std::process::id()));
    std::fs::write(&outside, b"not StrataField's").unwrap();
    let escaping = format!(
        "attachments/../../{}",
        outside.file_name().unwrap().to_string_lossy()
    );

    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-1")))
        .unwrap();
    db.with_tx(|tx| {
        for (id, path) in [("f1", escaping.as_str()), ("f2", "../elsewhere.pdf"), ("f3", "attachments")] {
            tx.execute(
                "INSERT INTO files (id, borewell_id, kind, file_path, original_name, created_at) VALUES (?1, ?2, 'pdf', ?3, 'x.pdf', '2026-01-01')",
                rusqlite::params![id, b.id, path],
            )?;
        }
        Ok(())
    })
    .unwrap();

    let record = db.with(|c| repo::record(c, dir.path(), &b.id)).unwrap();
    assert!(
        record.files.iter().all(|f| f.file_path.is_empty()),
        "shown as missing, never resolved outside: {:?}",
        record
            .files
            .iter()
            .map(|f| &f.file_path)
            .collect::<Vec<_>>()
    );

    // Removing the records, deleting the borewell for good and restoring must leave the file alone.
    for id in ["f1", "f2", "f3"] {
        db.with_tx(|tx| attachments::remove(tx, dir.path(), "files", id))
            .unwrap();
    }
    assert!(
        outside.is_file(),
        "a file outside the data folder was moved or deleted"
    );
    assert!(
        std::fs::read_dir(dir.path())
            .unwrap()
            .all(|e| e.unwrap().file_name() != attachments::PARKED_DIR),
        "nothing was set aside"
    );
    db.with(|c| attachments::bring_back_parked(c, dir.path()))
        .unwrap();
    assert!(outside.is_file());
    std::fs::remove_file(outside).unwrap();
}

#[test]
fn zones_can_be_renamed_and_merged() {
    let (_dir, db) = open_temp();
    let mut a = input("BW-A");
    a.project = "Zone 1".into();
    let mut b = input("BW-B");
    b.project = "Zone one".into(); // the same place, typed differently
    let a = db.with_tx(|tx| borewells::create(tx, &a)).unwrap();
    let b = db.with_tx(|tx| borewells::create(tx, &b)).unwrap();
    let zone = |id: &str| db.with(|c| borewells::get(c, id)).unwrap().project;

    // A new name: only the name changes.
    db.with_tx(|tx| projects::rename(tx, b.project_id.as_deref().unwrap(), "Zone 1 (old)"))
        .unwrap();
    assert_eq!(zone(&b.id), "Zone 1 (old)");
    assert_eq!(db.with(projects::list).unwrap().len(), 2);

    // A name another zone has (in any case): the borewells move there and this zone goes.
    db.with_tx(|tx| projects::rename(tx, b.project_id.as_deref().unwrap(), "zone 1"))
        .unwrap();
    assert_eq!(zone(&b.id), "Zone 1");
    let zones = db.with(projects::list).unwrap();
    assert_eq!(zones.len(), 1);
    assert_eq!(zones[0].borewell_count, 2);
    assert_eq!(zones[0].id, a.project_id.unwrap());

    assert!(db
        .with_tx(|tx| projects::rename(tx, &zones[0].id, "  "))
        .is_err());
    assert!(db
        .with_tx(|tx| projects::rename(tx, "no-such-zone", "Zone 9"))
        .is_err());
}

#[test]
fn import_notes_are_kept_in_history_and_recent_history_is_newest_first() {
    let (dir, db) = open_temp();
    let request = ImportRequest {
        file_name: "site log.xlsx".into(),
        borewells: vec![ImportedBorewell {
            borewell: input("BW-IMP"),
            notes: vec![
                "No water level was found.".into(),
                "No drilling date was found.".into(),
            ],
            ..Default::default()
        }],
        ..Default::default()
    };
    let result = db
        .with_tx(|tx| repo::import_batch(tx, dir.path(), &request))
        .unwrap();

    let history = db
        .with(|c| misc::history_for(c, "borewell", &result.borewell_ids[0]))
        .unwrap();
    assert!(history.iter().any(|h| {
        h.summary
        == "Notes from reading site log.xlsx: No water level was found. No drilling date was found."
    }));

    let recent = db.with(|c| misc::history_recent(c, 2)).unwrap();
    assert_eq!(recent.len(), 2);
    assert!(recent[0].id > recent[1].id);
    assert_eq!(recent[0].summary, "Imported 1 borewell from site log.xlsx");
}

#[test]
fn correcting_the_water_level_or_date_corrects_the_reading_it_came_from() {
    let (_dir, db) = open_temp();
    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-W3")))
        .unwrap();
    let edit = |f: &dyn Fn(&mut strata_db::models::BorewellInput)| {
        let mut i = input("BW-W3");
        let now = db.with(|c| borewells::get(c, &b.id)).unwrap();
        i.water_level = now.water_level;
        i.dynamic_water_level = now.dynamic_water_level;
        f(&mut i);
        db.with_tx(|tx| borewells::update(tx, &b.id, &i)).unwrap()
    };
    let add = |on: &str, level: Option<f64>, pumping: Option<f64>| {
        let r = WaterReading {
            measured_on: on.into(),
            static_level: level,
            dynamic_level: pumping,
            ..Default::default()
        };
        db.with_tx(|tx| layers::add_water_reading(tx, &b.id, &r))
            .unwrap()
    };
    let later = add("2027-08-01", Some(125.0), None);

    // A slip in the level, put right in Edit details, stays right when a reading is added.
    edit(&|i| i.water_level = Some(152.0));
    add("2027-09-01", None, Some(170.0));
    assert_eq!(
        levels(&db, &b.id),
        vec![
            ("2026-08-08".into(), Some(110.0)),
            ("2027-08-01".into(), Some(152.0)),
            ("2027-09-01".into(), None)
        ]
    );
    let now = db.with(|c| borewells::get(c, &b.id)).unwrap();
    assert_eq!(now.water_level, Some(152.0));

    // The lowering date moves the reading recorded with the borewell, and no other.
    let moved = edit(&|i| i.date = "2016-08-08".into());
    assert_eq!(moved.water_level, Some(152.0));
    assert_eq!(levels(&db, &b.id)[0], ("2016-08-08".into(), Some(110.0)));
    assert_eq!(levels(&db, &b.id).len(), 3);

    // Emptied: the reading goes, and the one before it is the newest again.
    let emptied = edit(&|i| i.water_level = None);
    assert_eq!(emptied.water_level, Some(110.0));
    assert!(!levels(&db, &b.id).iter().any(|l| l.0 == later.measured_on));
}

#[test]
fn removing_the_only_reading_also_clears_the_level_it_gave() {
    let (_dir, db) = open_temp();
    let mut dry = input("BW-W4");
    dry.water_level = None;
    let b = db.with_tx(|tx| borewells::create(tx, &dry)).unwrap();
    let wrong = WaterReading {
        measured_on: "2027-08-01".into(),
        static_level: Some(999.0),
        ..Default::default()
    };
    let wrong = db
        .with_tx(|tx| layers::add_water_reading(tx, &b.id, &wrong))
        .unwrap();
    db.with_tx(|tx| layers::delete_water_reading(tx, &wrong.id))
        .unwrap();
    let now = db.with(|c| borewells::get(c, &b.id)).unwrap();
    assert_eq!(now.water_level, None);
}

#[test]
fn an_edit_keeps_the_position_accuracy_and_ground_height_until_the_place_changes() {
    let (_dir, db) = open_temp();
    let mut i = input("BW-E1");
    i.location_accuracy_m = Some(6.0);
    i.ground_elevation_m = Some(121.0);
    let b = db.with_tx(|tx| borewells::create(tx, &i)).unwrap();
    // The form does not send them.
    let mut edit = input("BW-E1");
    edit.owner_name = "Corrected".into();
    let after = db
        .with_tx(|tx| borewells::update(tx, &b.id, &edit))
        .unwrap();
    assert_eq!(
        (after.location_accuracy_m, after.ground_elevation_m),
        (Some(6.0), Some(121.0))
    );
    edit.latitude = Some(26.9);
    let moved = db
        .with_tx(|tx| borewells::update(tx, &b.id, &edit))
        .unwrap();
    assert_eq!(
        (moved.location_accuracy_m, moved.ground_elevation_m),
        (None, None)
    );
}

#[test]
fn layers_carry_the_group_of_their_soil_type() {
    let (_dir, db) = open_temp();
    let b = db
        .with_tx(|tx| borewells::create(tx, &input("BW-G1")))
        .unwrap();
    let murrum = Material {
        id: String::new(),
        name: "Murrum".into(),
        color: "#aa5500".into(),
        pattern: "dots".into(),
        is_custom: true,
        lithology_class: None,
        lithology_family: Some("SAND".into()),
    };
    let murrum = db.with_tx(|tx| materials::create(tx, &murrum)).unwrap();
    db.with_tx(|tx| layers::replace_strata(tx, &b.id, &[layer(0.0, 90.0, &murrum.id)]))
        .unwrap();
    let listed = db
        .with(|c| borewells::search(c, &Default::default()))
        .unwrap();
    assert_eq!(
        listed[0].strata[0].lithology_family.as_deref(),
        Some("SAND")
    );
}
