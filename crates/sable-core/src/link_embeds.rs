use sable_link_preview::{
    Dearrow, DearrowThumbnail, Embed, EmbedLink, YoutubeFrame, YoutubeVideo, embed_link,
    parse_public_url, resolve_embed,
};
use url::Url;

use crate::SignedIn;
use crate::link_previews::{service_json, service_url};
use crate::protocol::{
    DearrowFallbackView, DearrowOptionsView, LinkEmbedView, RpcCode, RpcError, YoutubeFrameView,
};

/// With `time`, the frame stands in for a moment `DeArrow` has not rendered.
#[derive(Debug, PartialEq)]
struct Thumbnail {
    frame: Option<YoutubeFrame>,
    time: Option<f64>,
}

impl Thumbnail {
    fn choose(options: Option<DearrowOptionsView>, dearrow: Option<&Dearrow>) -> Self {
        let picked = dearrow.and_then(|dearrow| dearrow.thumbnail);
        let (Some(options), None | Some(DearrowThumbnail::Time(_))) = (options, picked) else {
            return Self {
                frame: None,
                time: None,
            };
        };
        let frame = match options.frame {
            YoutubeFrameView::Start => YoutubeFrame::Start,
            YoutubeFrameView::Middle => YoutubeFrame::Middle,
            YoutubeFrameView::End => YoutubeFrame::End,
        };
        Self {
            frame: (options.fallback != DearrowFallbackView::Original).then_some(frame),
            time: match picked {
                Some(DearrowThumbnail::Time(time)) => Some(time),
                _ if options.fallback == DearrowFallbackView::Random => {
                    dearrow.and_then(|dearrow| dearrow.random_time)
                }
                _ => None,
            },
        }
    }

    fn service_url(&self, service: &str, video: &YoutubeVideo) -> Result<Url, RpcError> {
        let mut url = service_url(service, "embed/youtube/thumbnail")?;
        let mut query = url.query_pairs_mut();
        query.append_pair("v", &video.id);
        if let Some(frame) = self.frame {
            query.append_pair(
                "frame",
                match frame {
                    YoutubeFrame::Start => "start",
                    YoutubeFrame::Middle => "middle",
                    YoutubeFrame::End => "end",
                },
            );
        }
        if let Some(time) = self.time {
            query.append_pair("time", &time.to_string());
        }
        drop(query);
        Ok(url)
    }
}

impl SignedIn {
    /// `None` when there is nothing to play, an error when asking again may help.
    pub(crate) async fn link_embed(
        &self,
        service: &str,
        url: &str,
        tunnel: bool,
        options: Option<DearrowOptionsView>,
    ) -> Result<Option<LinkEmbedView>, RpcError> {
        let Some(link) = parse_public_url(url, None).and_then(|url| embed_link(&url)) else {
            return Ok(None);
        };
        let embed = if tunnel {
            self.tunnel_embed(service, &link, options.is_some()).await?
        } else {
            service_embed(service, &link, options.is_some()).await?
        };
        let Some(embed) = embed else {
            return Ok(None);
        };
        let thumbnail = match &link {
            EmbedLink::Youtube(video) => {
                let chosen = Thumbnail::choose(options, embed.dearrow.as_ref());
                Some(if tunnel {
                    self.hand_out_thumbnail(service, video, &chosen)
                } else {
                    chosen.service_url(service, video)?.into()
                })
            }
            _ => None,
        };
        Ok(Some(LinkEmbedView {
            url: embed.url,
            title: embed
                .dearrow
                .and_then(|dearrow| dearrow.title)
                .or(embed.title),
            author: embed.author,
            thumbnail,
        }))
    }

    async fn tunnel_embed(
        &self,
        service: &str,
        link: &EmbedLink,
        dearrow: bool,
    ) -> Result<Option<Embed>, RpcError> {
        let fetch = self
            .tunnel_fetch(service)
            .await?
            .ok_or(RpcCode::Unavailable)?;
        match resolve_embed(&fetch, link, dearrow).await {
            Ok(embed) => Ok(Some(embed)),
            Err(error) if error.is_temporary() => {
                tracing::warn!("tunnel embed failed: {error}");
                Err(RpcCode::Unavailable.into())
            }
            Err(_) => Ok(None),
        }
    }

    fn hand_out_thumbnail(
        &self,
        service: &str,
        video: &YoutubeVideo,
        chosen: &Thumbnail,
    ) -> String {
        let frame = video.thumbnail(chosen.frame);
        let (source, fallback) = match chosen.time {
            Some(time) => (video.dearrow_thumbnail(time), Some(frame)),
            None => (frame, None),
        };
        self.hand_out_image(service, source.clone(), fallback);
        source
    }
}

async fn service_embed(
    service: &str,
    link: &EmbedLink,
    dearrow: bool,
) -> Result<Option<Embed>, RpcError> {
    let mut endpoint = service_url(service, "embed")?;
    endpoint.query_pairs_mut().append_pair("url", &link.url());
    if dearrow {
        endpoint.query_pairs_mut().append_pair("dearrow", "true");
    }
    service_json(endpoint).await
}

#[cfg(test)]
mod tests {
    use sable_link_preview::{Dearrow, DearrowThumbnail, YoutubeFrame};
    use serde_json::json;
    use wiremock::matchers::{method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::Thumbnail;
    use crate::protocol::{
        DearrowFallbackView, DearrowOptionsView, LinkEmbedView, RpcError, YoutubeFrameView,
    };

    fn chosen(
        fallback: DearrowFallbackView,
        thumbnail: Option<DearrowThumbnail>,
    ) -> (Option<YoutubeFrame>, Option<f64>) {
        let options = DearrowOptionsView {
            fallback,
            frame: YoutubeFrameView::End,
        };
        let dearrow = Dearrow {
            title: None,
            thumbnail,
            random_time: Some(10.0),
        };
        let Thumbnail { frame, time } = Thumbnail::choose(Some(options), Some(&dearrow));
        (frame, time)
    }

    #[test]
    fn a_thumbnail_follows_dearrow_then_the_fallback() {
        use DearrowFallbackView::{Original, Random, YoutubeAutogen};
        let end = Some(YoutubeFrame::End);
        let moment = Some(DearrowThumbnail::Time(3.5));
        assert_eq!(chosen(YoutubeAutogen, moment), (end, Some(3.5)));
        assert_eq!(chosen(Random, moment), (end, Some(3.5)));
        assert_eq!(chosen(Original, moment), (None, Some(3.5)));
        assert_eq!(chosen(YoutubeAutogen, None), (end, None));
        assert_eq!(chosen(Random, None), (end, Some(10.0)));
        assert_eq!(chosen(Original, None), (None, None));
        let original = Some(DearrowThumbnail::Original);
        assert_eq!(chosen(Random, original), (None, None));
    }

    async fn embed(
        service: &MockServer,
        url: &str,
        dearrow: bool,
    ) -> Result<Option<LinkEmbedView>, RpcError> {
        let server = matrix_sdk::test_utils::mocks::MatrixMockServer::new().await;
        let client = server.client_builder().build().await;
        let (core, _events) = crate::test_support::signed_in_core(&server, client).await;
        let options = dearrow.then_some(DearrowOptionsView {
            fallback: DearrowFallbackView::YoutubeAutogen,
            frame: YoutubeFrameView::Middle,
        });
        let session = core.signed_in()?;
        session
            .link_embed(&service.uri(), url, false, options)
            .await
    }

    #[tokio::test]
    async fn the_service_is_asked_without_tracking() {
        let service = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/_soliditas/embed"))
            .and(query_param(
                "url",
                "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            ))
            .and(query_param("dearrow", "true"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({
                "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                "title": "Video",
                "author": "Channel",
                "dearrow": { "title": "Better", "thumbnail": { "time": 3.5 } },
            })))
            .expect(1)
            .mount(&service)
            .await;
        let view = embed(&service, "https://youtu.be/dQw4w9WgXcQ?si=me&t=3", true)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(view.title.as_deref(), Some("Better"));
        assert_eq!(view.author.as_deref(), Some("Channel"));
        assert_eq!(
            view.thumbnail,
            Some(format!(
                "{}/_soliditas/embed/youtube/thumbnail?v=dQw4w9WgXcQ&frame=middle&time=3.5",
                service.uri()
            ))
        );
    }

    #[tokio::test]
    async fn only_a_final_answer_means_there_is_nothing_to_play() {
        for (status, retry) in [(404, false), (400, false), (429, true), (502, true)] {
            let service = MockServer::start().await;
            Mock::given(method("GET"))
                .respond_with(ResponseTemplate::new(status))
                .mount(&service)
                .await;
            let answer = embed(&service, "https://vm.tiktok.com/ZN8HFUosA/", false).await;
            assert_eq!(answer.is_err(), retry, "{status}");
            assert!(answer.ok().flatten().is_none(), "{status}");
        }
    }
}
