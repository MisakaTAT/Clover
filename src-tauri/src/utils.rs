pub mod formatting;
pub(crate) mod metrics;
pub mod output;
pub mod sort;

pub(crate) fn check_plain_file_name(name: &str, code: &str) -> crate::AppResult<()> {
    if matches!(name, "" | "." | "..") || name.contains(['/', '\\', '\0']) {
        return Err(crate::AppError::validation(code));
    }
    Ok(())
}
