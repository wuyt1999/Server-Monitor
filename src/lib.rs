use serde_json::Value;
use std::{error::Error, io, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    time::timeout,
};

pub fn valid_host(host: &str) -> bool {
    !host.is_empty()
        && !host.starts_with('-')
        && host
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"@._:-".contains(&c))
}

type Failure = Box<dyn Error + Send + Sync>;
pub struct Session {
    child: tokio::process::Child,
    lines: tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    interval: u32,
    seq: u64,
}
async fn ssh_error(child: &mut tokio::process::Child, fallback: io::Error) -> io::Error {
    use tokio::io::AsyncReadExt;
    let Some(stderr) = child.stderr.take() else {
        return fallback;
    };
    let mut bytes = Vec::new();
    let _ = timeout(
        Duration::from_secs(2),
        stderr.take(4096).read_to_end(&mut bytes),
    )
    .await;
    let text = String::from_utf8_lossy(&bytes);
    if text.trim().is_empty() {
        fallback
    } else {
        io::Error::new(fallback.kind(), text.trim().to_owned())
    }
}

impl Session {
    pub async fn open(
        host: &str,
        interval: u32,
        count: u32,
        verify: bool,
    ) -> Result<Self, Failure> {
        if !valid_host(host) || !(1..=60).contains(&interval) {
            return Err("invalid SSH host or interval".into());
        }
        let mut script = String::from(include_str!("../collectors/linux/nvidia.py"));
        script.push('\n');
        script.push_str(include_str!("../collectors/linux/collector.py"));
        if verify {
            script.push('\n');
            script.push_str(include_str!("../collectors/linux/verify.py"));
        }
        script.push_str(&format!(
            "\nrun({interval},{count},{})\n",
            if verify { "Reference()" } else { "None" }
        ));
        let mut command = Command::new("ssh");
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command
            .args([
                "-T",
                "-o",
                "BatchMode=yes",
                "-o",
                "StrictHostKeyChecking=yes",
                "-o",
                "ConnectTimeout=10",
                "-o",
                "ServerAliveInterval=10",
                "-o",
                "ServerAliveCountMax=2",
                host,
                "python3 -I -B -u -",
            ])
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let mut stdin = child.stdin.take().unwrap();
        if let Err(error) =
            timeout(Duration::from_secs(30), stdin.write_all(script.as_bytes())).await?
        {
            // SSH may reject the host or key before the whole collector fits in stdin.
            return Err(ssh_error(&mut child, error).await.into());
        }
        drop(stdin);

        let lines = BufReader::new(child.stdout.take().unwrap()).lines();
        Ok(Self {
            child,
            lines,
            interval,
            seq: 0,
        })
    }

    pub async fn next_frame(&mut self) -> Result<(String, Value), Failure> {
        let line = timeout(
            Duration::from_secs(20 + self.interval as u64),
            self.lines.next_line(),
        )
        .await??;
        let Some(line) = line else {
            let error = io::Error::new(io::ErrorKind::UnexpectedEof, "SSH stream ended early");
            return Err(ssh_error(&mut self.child, error).await.into());
        };
        let frame: Value = serde_json::from_str(&line)?;
        self.seq += 1;
        if frame["seq"] != self.seq || !frame["users"].is_array() || !frame["cards"].is_array() {
            return Err("invalid collector frame".into());
        }
        Ok((line, frame))
    }

    pub async fn finish(mut self) -> Result<(), Failure> {
        if !timeout(Duration::from_secs(10), self.child.wait())
            .await??
            .success()
        {
            return Err("SSH or collector failed".into());
        }
        Ok(())
    }
}
#[test]
fn ssh_destination_cannot_be_an_option() {
    assert!(valid_host("gpu-cluster"));
    assert!(!valid_host("-oProxyCommand=foo"));
    assert!(!valid_host("-V"));
    assert!(!valid_host("x y"));
}
