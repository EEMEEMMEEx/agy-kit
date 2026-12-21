use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ErrorDetail {
    pub message: String,
    pub code: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ErrorResponse {
    pub error: ErrorDetail,
}

/// Format an error message and optional code into the gateway JSON envelope.
pub fn format_error_response(message: impl Into<String>, code: Option<&str>) -> ErrorResponse {
    let code = match code {
        Some(c) if !c.is_empty() => c.to_string(),
        _ => "INTERNAL_ERROR".to_string(),
    };
    ErrorResponse {
        error: ErrorDetail {
            message: message.into(),
            code,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_default_and_custom_error_codes() {
        assert_eq!(
            format_error_response("Test error", None),
            ErrorResponse {
                error: ErrorDetail {
                    message: "Test error".into(),
                    code: "INTERNAL_ERROR".into(),
                }
            }
        );
        assert_eq!(
            format_error_response("Rate limited", Some("RATE_LIMITED"))
                .error
                .code,
            "RATE_LIMITED"
        );
        assert_eq!(
            format_error_response("", None),
            ErrorResponse {
                error: ErrorDetail {
                    message: String::new(),
                    code: "INTERNAL_ERROR".into(),
                }
            }
        );
    }
}
