use std::{env, fs, io, path::PathBuf};

fn main() -> io::Result<()> {
    println!("cargo:rerun-if-changed=migrations");
    println!("cargo:rerun-if-changed=src/scripts");

    // Existing Windows checkouts can still contain CRLF. Embed LF scripts for the remote POSIX shell.
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("scripts");
    fs::create_dir_all(&output)?;
    for entry in fs::read_dir("src/scripts")? {
        let entry = entry?;
        if entry.path().extension().is_some_and(|ext| ext == "sh") {
            let script = fs::read_to_string(entry.path())?;
            fs::write(output.join(entry.file_name()), script.replace("\r\n", "\n"))?;
        }
    }

    tauri_build::build();
    Ok(())
}
