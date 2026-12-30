using System.Net;
using System.Text.Json;
using Lib.Net.Http.WebPush;
using Lib.Net.Http.WebPush.Authentication;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Store.Application.Common.Interfaces;
using Store.Infrastructure.Options;

namespace Store.Infrastructure.Push;

public sealed class WebPushSender : IPushSender
{
    private const int Attempts = 3;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly HttpClient _http;
    private readonly WebPushOptions _options;
    private readonly ILogger<WebPushSender> _logger;

    public WebPushSender(HttpClient http, IOptions<WebPushOptions> options, ILogger<WebPushSender> logger)
    {
        _http = http; _options = options.Value; _logger = logger;
    }

    public string? PublicKey => _options.IsConfigured ? _options.PublicKey : null;

    public async Task<PushSendResult> SendAsync(Store.Domain.Entities.PushSubscription subscription, PushPayload payload, CancellationToken ct = default)
    {
        if (!_options.IsConfigured) return PushSendResult.Failed;

        using var vapid = new VapidAuthentication(_options.PublicKey, _options.PrivateKey) { Subject = _options.Subject };
        var client = new PushServiceClient(_http) { DefaultAuthentication = vapid, AutoRetryAfter = false };
        var target = new PushSubscription { Endpoint = subscription.Endpoint };
        target.SetKey(PushEncryptionKeyName.P256DH, subscription.P256dh);
        target.SetKey(PushEncryptionKeyName.Auth, subscription.Auth);

        for (var attempt = 1; ; attempt++)
        {
            try
            {
                // High urgency wakes a dozing Android phone; one day TTL covers a phone that is off or offline.
                var message = new PushMessage(JsonSerializer.Serialize(payload, Json)) { Urgency = PushMessageUrgency.High, TimeToLive = 86_400 };
                await client.RequestPushMessageDeliveryAsync(target, message, ct);
                return PushSendResult.Sent;
            }
            catch (PushServiceClientException ex) when (ex.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Gone)
            {
                return PushSendResult.Expired;
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                var status = (ex as PushServiceClientException)?.StatusCode;
                var transient = ex is HttpRequestException or TaskCanceledException || status is HttpStatusCode.TooManyRequests or >= HttpStatusCode.InternalServerError;
                // The endpoint is a capability URL, so only the subscription id is logged.
                if (!transient || attempt == Attempts)
                {
                    _logger.LogWarning(ex, "Push to subscription {SubscriptionId} failed ({Status})", subscription.Id, status);
                    return PushSendResult.Failed;
                }
                await Task.Delay(TimeSpan.FromSeconds(attempt * 2), ct);
            }
        }
    }
}
