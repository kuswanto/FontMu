//! Developer tool: scans this machine's fonts into a throwaway library and prints stats.
//! Run with `cargo run --release -p fontmu-core --example scan`. Read-only for fonts.

use fontmu_core::Library;
use std::collections::BTreeMap;
use std::time::Instant;

fn main() {
    let dir = std::env::temp_dir().join("fontmu-scan-example");
    let mut library = Library::open(&dir).expect("open library");

    for pass in ["cold/cached", "incremental"] {
        let start = Instant::now();
        let plan = library.scan_plan().unwrap();
        let output = plan.scan(&library.scan_cache());
        let (parsed, reused) = (output.parsed, output.reused);
        library.apply_scan(output).unwrap();
        println!(
            "{pass}: {:?} parsed={parsed} reused={reused}",
            start.elapsed()
        );
    }

    let summary = library.summary();
    println!("{summary:#?}");

    let mut samples: BTreeMap<String, usize> = BTreeMap::new();
    for font in library.fonts() {
        *samples.entry(font.sample_text.clone()).or_default() += 1;
    }
    println!("sample texts: {samples:?}");
    for family in ["Kohinoor Bangla", "Hiragino Sans", "Klee", "Arial", "Webdings", "Menlo"] {
        if let Some(f) = library.fonts().iter().find(|f| f.family == family) {
            println!(
                "{family}: sample={:?} mono={} active={} scripts={:?}",
                f.sample_text, f.is_monospaced, f.is_active, f.scripts
            );
        }
    }
    let inactive: Vec<_> = library.fonts().iter().filter(|f| !f.is_active).take(8).map(|f| f.path.display().to_string()).collect();
    println!("inactive sample: {inactive:#?}");
}
