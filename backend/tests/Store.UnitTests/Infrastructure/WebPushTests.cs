using System.Buffers.Binary;
using System.Buffers.Text;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Store.Application.Common.Interfaces;
using Store.Application.Features.Push;
using Store.Domain.Entities;
using Store.Infrastructure.Options;
using Store.Infrastructure.Push;

namespace Store.UnitTests.Infrastructure;

public class WebPushTests
{
    private const string Endpoint = "https://fcm.googleapis.com/fcm/send/abc";

    [Theory]
    [InlineData(Endpoint, true)]
    [InlineData("https://updates.push.services.mozilla.com/wpush/v2/x", true)]
    [InlineData("https://db5p.notify.windows.com/w/?token=x", true)]
    [InlineData("https://web.push.apple.com/x", true)]
    [InlineData("http://fcm.googleapis.com/x", false)]
    [InlineData("https://fcm.googleapis.com:8443/x", false)]
    [InlineData("https://fcm.googleapis.com@evil.com/x", false)]
    [InlineData("https://evilfcm.googleapis.com.evil.com/x", false)]
    [InlineData("https://notfcm.googleapis.com/x", false)]
    [InlineData("http://postgres:5432/", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void Only_browser_push_services_are_accepted(string? endpoint, bool expected) =>
        Assert.Equal(expected, PushEndpoint.IsAllowed(endpoint));

    [Fact]
    public void Subscription_keys_must_have_the_right_length()
    {
        var validator = new SubscribePushCommandValidator();
        var key = Base64Url.EncodeToString(new byte[65]);
        var auth = Base64Url.EncodeToString(new byte[16]);
        Assert.True(validator.Validate(new SubscribePushCommand(Endpoint, key, auth)).IsValid);
        Assert.False(validator.Validate(new SubscribePushCommand(Endpoint, auth, auth)).IsValid);
        Assert.False(validator.Validate(new SubscribePushCommand(Endpoint, "***", auth)).IsValid);
    }

    [Fact]
    public async Task Payload_is_encrypted_for_the_device_and_signed_with_vapid()
    {
        using var device = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var auth = RandomNumberGenerator.GetBytes(16);
        var handler = new CapturingHandler(HttpStatusCode.Created);

        var result = await Sender(handler).SendAsync(Subscription(device, auth), new PushPayload("طلب جديد", "RIV-1 من سارة", "orders/1", "n1"));

        Assert.Equal(PushSendResult.Sent, result);
        Assert.Equal(Endpoint, handler.Url);
        Assert.StartsWith("vapid ", handler.Authorization, StringComparison.OrdinalIgnoreCase);
        Assert.Equal("high", handler.Urgency);
        Assert.DoesNotContain("سارة", Encoding.UTF8.GetString(handler.Body!));
        using var json = JsonDocument.Parse(Decrypt(handler.Body!, device, auth));
        Assert.Equal("طلب جديد", json.RootElement.GetProperty("title").GetString());
        Assert.Equal("orders/1", json.RootElement.GetProperty("path").GetString());
    }

    [Theory]
    [InlineData(HttpStatusCode.Gone, PushSendResult.Expired)]
    [InlineData(HttpStatusCode.NotFound, PushSendResult.Expired)]
    [InlineData(HttpStatusCode.Forbidden, PushSendResult.Failed)]
    public async Task Push_service_errors_are_classified(HttpStatusCode status, PushSendResult expected)
    {
        using var device = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        Assert.Equal(expected, await Sender(new CapturingHandler(status)).SendAsync(Subscription(device, new byte[16]), new PushPayload("a", "b", null, "t")));
    }

    private static byte[] PublicKey(ECParameters p) => [4, .. p.Q.X!, .. p.Q.Y!];

    private static PushSubscription Subscription(ECDiffieHellman device, byte[] auth) => new()
    {
        Endpoint = Endpoint,
        P256dh = Base64Url.EncodeToString(PublicKey(device.ExportParameters(false))),
        Auth = Base64Url.EncodeToString(auth)
    };

    private static WebPushSender Sender(HttpMessageHandler handler)
    {
        using var vapid = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var p = vapid.ExportParameters(true);
        var options = new WebPushOptions { PublicKey = Base64Url.EncodeToString(PublicKey(p)), PrivateKey = Base64Url.EncodeToString(p.D) };
        return new WebPushSender(new HttpClient(handler), Microsoft.Extensions.Options.Options.Create(options), NullLogger<WebPushSender>.Instance);
    }

    /// <summary>The receiving side of RFC 8291 (aes128gcm), as a browser does it.</summary>
    private static byte[] Decrypt(byte[] body, ECDiffieHellman device, byte[] auth)
    {
        var salt = body[..16];
        Assert.True(BinaryPrimitives.ReadUInt32BigEndian(body.AsSpan(16)) > 0);
        var serverKey = body[21..(21 + body[20])];
        var cipher = body[(21 + body[20])..];
        using var server = ECDiffieHellman.Create(new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256,
            Q = new ECPoint { X = serverKey[1..33], Y = serverKey[33..65] }
        });
        var shared = device.DeriveRawSecretAgreement(server.PublicKey);
        byte[] info = [.. "WebPush: info\0"u8, .. PublicKey(device.ExportParameters(false)), .. serverKey];
        var ikm = HKDF.DeriveKey(HashAlgorithmName.SHA256, shared, 32, auth, info);
        var key = HKDF.DeriveKey(HashAlgorithmName.SHA256, ikm, 16, salt, "Content-Encoding: aes128gcm\0"u8.ToArray());
        var nonce = HKDF.DeriveKey(HashAlgorithmName.SHA256, ikm, 12, salt, "Content-Encoding: nonce\0"u8.ToArray());
        var plain = new byte[cipher.Length - 16];
        using var aes = new AesGcm(key, 16);
        aes.Decrypt(nonce, cipher.AsSpan(0, plain.Length), cipher.AsSpan(plain.Length), plain);
        return plain[..Array.LastIndexOf(plain, (byte)2)];
    }

    private sealed class CapturingHandler(HttpStatusCode status) : HttpMessageHandler
    {
        public string? Url, Authorization, Urgency;
        public byte[]? Body;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Url = request.RequestUri!.ToString();
            Authorization = request.Headers.Authorization?.ToString();
            Urgency = request.Headers.TryGetValues("Urgency", out var u) ? u.Single() : null;
            Body = await request.Content!.ReadAsByteArrayAsync(ct);
            return new HttpResponseMessage(status);
        }
    }
}
