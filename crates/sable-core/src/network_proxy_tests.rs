use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::{ProxyKind, ProxySettings, install, load, relay, restart_needed, save, update};

fn settings(kind: ProxyKind, port: u16) -> ProxySettings {
    ProxySettings {
        kind,
        host: "127.0.0.1".into(),
        port,
        username: "ada".into(),
        password: "p@ss:word".into(),
    }
}

#[test]
fn a_saved_proxy_reads_back_and_clears() {
    let dir = tempfile::tempdir().unwrap();
    let saved = settings(ProxyKind::Socks5, 1080);
    save(dir.path(), Some(&saved)).unwrap();

    assert!(load(dir.path()).unwrap() == Some(saved));
    let file = std::fs::read_to_string(dir.path().join(super::FILE)).unwrap();
    assert!(!file.contains("p@ss"));

    save(dir.path(), None).unwrap();
    assert!(load(dir.path()).unwrap().is_none());
}

#[test]
fn a_saved_proxy_without_its_key_is_an_error() {
    let dir = tempfile::tempdir().unwrap();
    save(dir.path(), Some(&settings(ProxyKind::Http, 3128))).unwrap();
    std::fs::write(dir.path().join(super::KEY), "gone").unwrap();

    assert!(load(dir.path()).is_err());
}

#[test]
fn a_change_applies_without_a_restart_until_signed_in() {
    let dir = tempfile::tempdir().unwrap();
    assert!(install(dir.path()).is_none());
    assert!(!crate::tls::proxy_configured());

    update(dir.path(), Some(settings(ProxyKind::Socks5, 1080)), false).unwrap();
    assert!(
        install(dir.path())
            .unwrap()
            .starts_with("http://127.0.0.1:")
    );
    assert!(crate::tls::proxy_configured());
    assert!(!restart_needed());

    update(dir.path(), None, true).unwrap();
    assert!(install(dir.path()).is_none());
    assert!(!crate::tls::proxy_configured());
    assert!(restart_needed());
}

#[test]
fn credentials_are_percent_encoded_in_the_core_url() {
    let url = settings(ProxyKind::Socks5, 1080).url().unwrap();

    assert_eq!(url.as_str(), "socks5h://ada:p%40ss%3Aword@127.0.0.1:1080");
}

async fn echo_server() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            tokio::spawn(async move {
                let (mut reader, mut writer) = stream.split();
                let _ = tokio::io::copy(&mut reader, &mut writer).await;
            });
        }
    });
    port
}

async fn read_head(stream: &mut TcpStream) -> String {
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        let mut byte = [0u8; 1];
        if stream.read(&mut byte).await.unwrap() == 0 {
            break;
        }
        head.push(byte[0]);
    }
    String::from_utf8(head).unwrap()
}

async fn http_proxy() -> u16 {
    use base64::Engine;

    let expected = format!(
        "proxy-authorization: basic {}",
        base64::engine::general_purpose::STANDARD.encode("ada:p@ss:word")
    )
    .to_lowercase();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut client, _)) = listener.accept().await {
            let expected = expected.clone();
            tokio::spawn(async move {
                let head = read_head(&mut client).await;
                if !head.to_lowercase().contains(&expected) {
                    let _ = client
                        .write_all(b"HTTP/1.1 407 Proxy Authentication Required\r\n\r\n")
                        .await;
                    return;
                }
                let target = head.split_whitespace().nth(1).unwrap().to_owned();
                let mut server = TcpStream::connect(target).await.unwrap();
                client
                    .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                    .await
                    .unwrap();
                let _ = tokio::io::copy_bidirectional(&mut client, &mut server).await;
            });
        }
    });
    port
}

async fn socks_proxy() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut client, _)) = listener.accept().await {
            tokio::spawn(async move {
                let mut greeting = [0u8; 2];
                client.read_exact(&mut greeting).await.unwrap();
                let mut methods = vec![0u8; usize::from(greeting[1])];
                client.read_exact(&mut methods).await.unwrap();
                if !methods.contains(&2) {
                    let _ = client.write_all(&[5, 0xff]).await;
                    return;
                }
                client.write_all(&[5, 2]).await.unwrap();

                let mut version = [0u8; 2];
                client.read_exact(&mut version).await.unwrap();
                let mut user = vec![0u8; usize::from(version[1])];
                client.read_exact(&mut user).await.unwrap();
                let mut length = [0u8; 1];
                client.read_exact(&mut length).await.unwrap();
                let mut password = vec![0u8; usize::from(length[0])];
                client.read_exact(&mut password).await.unwrap();
                if user != b"ada" || password != b"p@ss:word" {
                    let _ = client.write_all(&[1, 1]).await;
                    return;
                }
                client.write_all(&[1, 0]).await.unwrap();

                let mut request = [0u8; 4];
                client.read_exact(&mut request).await.unwrap();
                assert_eq!(request[3], 3, "names resolve on the proxy");
                client.read_exact(&mut length).await.unwrap();
                let mut host = vec![0u8; usize::from(length[0])];
                client.read_exact(&mut host).await.unwrap();
                let mut port = [0u8; 2];
                client.read_exact(&mut port).await.unwrap();
                let host = String::from_utf8(host)
                    .unwrap()
                    .replace("localhost", "127.0.0.1");
                let mut server = TcpStream::connect((host.as_str(), u16::from_be_bytes(port)))
                    .await
                    .unwrap();
                client
                    .write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0])
                    .await
                    .unwrap();
                let _ = tokio::io::copy_bidirectional(&mut client, &mut server).await;
            });
        }
    });
    port
}

async fn through_relay(upstream: Option<ProxySettings>, request: &[u8]) -> (String, TcpStream) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let (client, _) = listener.accept().await.unwrap();
        let _ = relay(client, upstream.as_ref()).await;
    });
    let mut client = TcpStream::connect(address).await.unwrap();
    client.write_all(request).await.unwrap();
    let head = read_head(&mut client).await;
    (head, client)
}

async fn assert_tunnels(upstream: ProxySettings) {
    let echo = echo_server().await;
    let request = format!("CONNECT localhost:{echo} HTTP/1.1\r\nHost: localhost:{echo}\r\n\r\n");
    let (head, mut client) = through_relay(Some(upstream), request.as_bytes()).await;
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");

    client.write_all(b"ping").await.unwrap();
    let mut answer = [0u8; 4];
    client.read_exact(&mut answer).await.unwrap();
    assert_eq!(&answer, b"ping");
}

#[tokio::test]
async fn the_relay_tunnels_through_an_http_proxy_with_credentials() {
    assert_tunnels(settings(ProxyKind::Http, http_proxy().await)).await;
}

#[tokio::test]
async fn the_relay_tunnels_through_a_socks5_proxy_with_credentials() {
    assert_tunnels(settings(ProxyKind::Socks5, socks_proxy().await)).await;
}

#[tokio::test]
async fn the_relay_fails_when_the_proxy_refuses_the_credentials() {
    let mut wrong = settings(ProxyKind::Http, http_proxy().await);
    wrong.password = "nope".into();
    let (head, _) = through_relay(Some(wrong), b"CONNECT localhost:1 HTTP/1.1\r\n\r\n").await;

    assert!(head.starts_with("HTTP/1.1 502"), "{head}");
}

#[tokio::test]
async fn the_relay_blocks_everything_without_a_readable_proxy() {
    let (head, _) = through_relay(None, b"CONNECT localhost:443 HTTP/1.1\r\n\r\n").await;

    assert!(head.starts_with("HTTP/1.1 502"), "{head}");
}

#[tokio::test]
async fn the_relay_only_tunnels() {
    let upstream = settings(ProxyKind::Http, http_proxy().await);
    let (head, _) =
        through_relay(Some(upstream), b"GET http://example.org/ HTTP/1.1\r\n\r\n").await;

    assert!(head.starts_with("HTTP/1.1 405"), "{head}");
}
