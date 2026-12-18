//! Authentication, sessions, email tokens, origin checks, and rate throttling.

use super::db::db;
use super::{bad, digest, err, id, internal, missing, now, text, token, Result};
use crate::routes::Shared;
use argon2::{
    password_hash::{rand_core::OsRng, SaltString},
    Argon2, PasswordHash, PasswordHasher, PasswordVerifier,
};
use axum::{
    extract::{Path, Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use rusqlite::params;
use serde_json::{json, Value};

pub async fn bootstrap_admin(st: &Shared) -> Result<()> {
    let read = |key| match std::env::var(key) {
        Ok(value) => Ok(value),
        Err(std::env::VarError::NotPresent) => Ok(String::new()),
        Err(_) => Err(bad(&format!("{key} must contain valid Unicode."))),
    };
    let address = read("MRINTEROP_ADMIN_EMAIL")?;
    let secret = read("MRINTEROP_ADMIN_PASSWORD")?;
    if address.is_empty() && secret.is_empty() {
        return Ok(());
    }
    if address.is_empty() || secret.is_empty() {
        return Err(bad(
            "Set both MRINTEROP_ADMIN_EMAIL and MRINTEROP_ADMIN_PASSWORD.",
        ));
    }
    let email = email_address(&address)?;
    let secret = validate_password(&secret)?;
    let name = read("MRINTEROP_ADMIN_NAME")?;
    let name = if name.is_empty() {
        "Admin"
    } else {
        name.trim()
    };
    validate_name(name)?;
    let hash = hash_password(secret).await?;
    db(st)?
        .execute(
            "INSERT INTO users(id,email,name,password,verified,is_admin) VALUES(?,?,?,?,1,1)
         ON CONFLICT(email) DO UPDATE SET verified=1,is_admin=1",
            params![id(), email, name, hash],
        )
        .map_err(internal)?;
    Ok(())
}
fn cookie(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|p| p.trim().strip_prefix("mrinterop_session="))
}
pub(super) fn user(st: &Shared, h: &HeaderMap) -> Result<Value> {
    let raw =
        cookie(h).ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Please sign in to continue."))?;
    db(st)?.query_row("SELECT u.id,u.email,u.name,u.verified,u.is_admin FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.hash=? AND s.expires>?",params![digest(raw),now()],|r|Ok(json!({"id":r.get::<_,String>(0)?,"email":r.get::<_,String>(1)?,"name":r.get::<_,String>(2)?,"verified":r.get::<_,bool>(3)?,"isAdmin":r.get::<_,bool>(4)?}))).map_err(|_|err(StatusCode::UNAUTHORIZED,"Please sign in to continue."))
}
pub(super) fn owner(st: &Shared, h: &HeaderMap, project: &str) -> Result<Value> {
    let u = user(st, h)?;
    if u["verified"] != true {
        return Err(err(
            StatusCode::FORBIDDEN,
            "Verify your email before opening projects.",
        ));
    }
    let data: String = db(st)?
        .query_row(
            "SELECT data FROM projects WHERE id=? AND owner=?",
            params![project, u["id"].as_str()],
            |r| r.get(0),
        )
        .map_err(|_| missing())?;
    serde_json::from_str(&data).map_err(internal)
}

pub async fn origin(request: Request, next: Next) -> Response {
    if !matches!(
        *request.method(),
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    ) {
        let expected = std::env::var("MRINTEROP_PUBLIC_URL")
            .unwrap_or_else(|_| "http://localhost:4567".into());
        if request
            .headers()
            .get(header::ORIGIN)
            .and_then(|v| v.to_str().ok())
            != Some(expected.trim_end_matches('/'))
        {
            return err(
                StatusCode::FORBIDDEN,
                "Open MrInterop to submit this request.",
            )
            .into_response();
        }
    }
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "private, no-store".parse().unwrap());
    response
        .headers_mut()
        .insert(header::VARY, "Cookie".parse().unwrap());
    response
}
fn throttle(st: &Shared, key: &str) -> Result<()> {
    let c = db(st)?;
    c.execute("INSERT INTO throttle(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires<? THEN 1 ELSE count+1 END,expires=CASE WHEN expires<? THEN excluded.expires ELSE expires END",params![key,now()+900,now(),now()]).map_err(internal)?;
    let n: i64 = c
        .query_row("SELECT count FROM throttle WHERE key=?", [key], |r| {
            r.get(0)
        })
        .map_err(internal)?;
    if n > 10 {
        Err(err(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many attempts. Please try again in 15 minutes.",
        ))
    } else {
        Ok(())
    }
}
async fn mail(st: &Shared, uid: &str, email: &str, kind: &str) -> Result<()> {
    use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
    let raw = token();
    let path = if kind == "verify" {
        "verify-email"
    } else {
        "reset-password"
    };
    let origin =
        std::env::var("MRINTEROP_PUBLIC_URL").unwrap_or_else(|_| "http://localhost:4567".into());
    let sender = std::env::var("MRINTEROP_MAIL_FROM")
        .unwrap_or_else(|_| "MrInterop <hello@mrinterop.local>".into());
    let host = std::env::var("MRINTEROP_SMTP_HOST").map_err(|_| {
        err(
            StatusCode::SERVICE_UNAVAILABLE,
            "Email delivery is unavailable. Please try again later.",
        )
    })?;
    let message=Message::builder().from(sender.parse().map_err(internal)?).to(email.parse().map_err(|_|bad("Enter a valid email address."))?).subject(if kind=="verify"{"Verify your MrInterop email"}else{"Reset your MrInterop password"}).body(format!("Open this link to continue:\n{origin}/{path}?token={raw}\n\nIf you did not request this, ignore this message.")).map_err(internal)?;
    let port = std::env::var("MRINTEROP_SMTP_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(587);
    let mut builder = if port == 1025
        || std::env::var("MRINTEROP_SMTP_ALLOW_INSECURE").as_deref() == Ok("true")
    {
        AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host)
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&host).map_err(internal)?
    }
    .port(port);
    if let Ok(username) = std::env::var("MRINTEROP_SMTP_USER") {
        builder = builder.credentials(lettre::transport::smtp::authentication::Credentials::new(
            username,
            std::env::var("MRINTEROP_SMTP_PASSWORD").unwrap_or_default(),
        ));
    }
    db(st)?
        .execute(
            "INSERT INTO tokens VALUES(?,?,?,?)",
            params![
                digest(&raw),
                uid,
                kind,
                now() + if kind == "verify" { 86400 } else { 3600 }
            ],
        )
        .map_err(internal)?;
    builder.build().send(message).await.map_err(|e| {
        tracing::error!(error=%e,"email failed");
        err(
            StatusCode::SERVICE_UNAVAILABLE,
            "Email delivery is unavailable. Please try again later.",
        )
    })?;
    Ok(())
}
fn password(v: &Value) -> Result<String> {
    validate_password(text(v, "password")?)
}
fn validate_password(p: &str) -> Result<String> {
    if p.chars().count() < 12 || p.len() > 256 {
        return Err(bad(
            "Use a password of at least 12 characters, up to 256 bytes.",
        ));
    }
    Ok(p.to_owned())
}
fn email_address(value: &str) -> Result<String> {
    let email = value.trim().to_lowercase();
    if email.len() > 254 || !email.contains('@') || email.contains(['\r', '\n']) {
        return Err(bad("Enter a valid email address."));
    }
    Ok(email)
}
fn validate_name(name: &str) -> Result<()> {
    if name.is_empty() || name.len() > 120 {
        return Err(bad("Enter your name, up to 120 characters."));
    }
    Ok(())
}
async fn hash_password(p: String) -> Result<String> {
    tokio::task::spawn_blocking(move || {
        Argon2::default()
            .hash_password(p.as_bytes(), &SaltString::generate(&mut OsRng))
            .map(|h| h.to_string())
            .map_err(internal)
    })
    .await
    .map_err(internal)?
}
pub async fn auth_get(State(st): State<Shared>, h: HeaderMap) -> Result<Json<Value>> {
    Ok(Json(user(&st, &h)?))
}
pub async fn auth(
    State(st): State<Shared>,
    Path(action): Path<String>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Response> {
    if action == "logout" {
        if let Some(raw) = cookie(&h) {
            db(&st)?
                .execute("DELETE FROM sessions WHERE hash=?", [digest(raw)])
                .map_err(internal)?;
        }
        return Ok((
            [(
                header::SET_COOKIE,
                "mrinterop_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
            )],
            Json(json!({"ok":true})),
        )
            .into_response());
    }
    if action == "verify" || action == "reset" {
        let raw = text(&v, "token")?;
        let kind = if action == "verify" {
            "verify"
        } else {
            "reset"
        };
        let hashed = if action == "reset" {
            Some(hash_password(password(&v)?).await?)
        } else {
            None
        };
        let mut c = db(&st)?;
        let tx = c.transaction().map_err(internal)?;
        let uid: String = tx
            .query_row(
                "SELECT user_id FROM tokens WHERE hash=? AND kind=? AND expires>?",
                params![digest(raw), kind, now()],
                |r| r.get(0),
            )
            .map_err(|_| bad("This link has expired or has already been used."))?;
        if let Some(hash) = hashed {
            tx.execute("UPDATE users SET password=? WHERE id=?", params![hash, uid])
                .map_err(internal)?;
            tx.execute("DELETE FROM sessions WHERE user_id=?", [&uid])
                .map_err(internal)?;
        } else {
            tx.execute("UPDATE users SET verified=1 WHERE id=?", [&uid])
                .map_err(internal)?;
        }
        tx.execute(
            "DELETE FROM tokens WHERE user_id=? AND kind=?",
            params![uid, kind],
        )
        .map_err(internal)?;
        tx.commit().map_err(internal)?;
        return Ok(Json(json!({"ok":true})).into_response());
    }
    let email = email_address(text(&v, "email")?)?;
    throttle(&st, &format!("{action}:{email}"))?;
    let existing = db(&st)?
        .query_row(
            "SELECT id,password FROM users WHERE email=?",
            [&email],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .ok();
    match action.as_str() {
        "signup" => {
            let p = password(&v)?;
            let name = text(&v, "name")?.trim();
            validate_name(name)?;
            let uid = if let Some((uid, _)) = existing {
                uid
            } else {
                let uid = id();
                let hash = hash_password(p).await?;
                db(&st)?
                    .execute(
                        "INSERT INTO users(id,email,name,password) VALUES(?,?,?,?)",
                        params![uid, email, name, hash],
                    )
                    .map_err(internal)?;
                uid
            };
            mail(&st, &uid, &email, "verify").await?;
            Ok(Json(json!({"ok":true})).into_response())
        }
        "forgot" | "resend" => {
            if let Some((uid, _)) = existing {
                mail(
                    &st,
                    &uid,
                    &email,
                    if action == "resend" {
                        "verify"
                    } else {
                        "reset"
                    },
                )
                .await?;
            }
            Ok(Json(json!({"ok":true})).into_response())
        }
        "login" => {
            let p = text(&v, "password")?.to_owned();
            if p.len() > 256 {
                return Err(bad("Invalid email or password."));
            }
            let (uid, hash) = existing.unwrap_or_default();
            let valid = tokio::task::spawn_blocking(move || match PasswordHash::new(&hash) {
                Ok(h) => Argon2::default().verify_password(p.as_bytes(), &h).is_ok(),
                Err(_) => {
                    let _ = Argon2::default()
                        .hash_password(p.as_bytes(), &SaltString::generate(&mut OsRng));
                    false
                }
            })
            .await
            .map_err(internal)?;
            if !valid {
                return Err(err(StatusCode::UNAUTHORIZED, "Invalid email or password."));
            }
            let raw = token();
            db(&st)?
                .execute(
                    "INSERT INTO sessions VALUES(?,?,?)",
                    params![digest(&raw), uid, now() + 604800],
                )
                .map_err(internal)?;
            let secure = if std::env::var("MRINTEROP_PUBLIC_URL")
                .unwrap_or_default()
                .starts_with("https://")
            {
                "; Secure"
            } else {
                ""
            };
            Ok(([(header::SET_COOKIE,format!("mrinterop_session={raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800{secure}"))],Json(json!({"ok":true}))).into_response())
        }
        _ => Err(missing()),
    }
}
