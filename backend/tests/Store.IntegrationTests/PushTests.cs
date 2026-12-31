using System.Buffers.Text;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using MediatR;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging.Abstractions;
using Store.Application.Common.Exceptions;
using Store.Application.Common.Interfaces;
using Store.Application.Features.Push;
using Store.Domain.Entities;
using Store.Domain.Enums;
using Store.Infrastructure.Persistence;
using Store.Infrastructure.Push;

namespace Store.IntegrationTests;

public class PushTests(RivalApiFactory factory) : IClassFixture<RivalApiFactory>
{
    [Theory]
    [InlineData("subscribe")]
    [InlineData("unsubscribe")]
    [InlineData("test")]
    [InlineData("problem")]
    public async Task Push_endpoints_require_an_admin(string action)
    {
        var response = await factory.CreateClient().PostAsJsonAsync($"/api/v1/admin/push/{action}", new { endpoint = "x" });
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [DbFact]
    public async Task New_notification_is_pushed_once_and_expired_devices_are_removed()
    {
        var sender = new FakeSender();
        await using var app = factory.WithWebHostBuilder(b => b.ConfigureTestServices(s =>
        {
            s.RemoveAll<IPushSender>();
            s.AddSingleton<IPushSender>(sender);
        }));
        var admin = await factory.CreateAdminClientAsync();
        string live = $"https://fcm.googleapis.com/fcm/send/live-{Guid.NewGuid()}", gone = $"https://fcm.googleapis.com/fcm/send/gone-{Guid.NewGuid()}";
        async Task<bool> SubscribeAsync(string endpoint)
        {
            var response = await admin.PostAsJsonAsync("/api/v1/admin/push/subscribe",
                new { endpoint, p256dh = Base64Url.EncodeToString(new byte[65]), auth = Base64Url.EncodeToString(new byte[16]) });
            response.EnsureSuccessStatusCode();
            return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("isNew").GetBoolean();
        }
        Assert.True(await SubscribeAsync(live));
        Assert.True(await SubscribeAsync(gone));
        Assert.False(await SubscribeAsync(live)); // re-subscribing is idempotent
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await admin.PostAsJsonAsync("/api/v1/admin/push/subscribe",
            new { endpoint = "http://postgres:5432/", p256dh = "x", auth = "x" })).StatusCode);

        var orderId = Guid.NewGuid();
        Notification fresh = new() { Type = NotificationType.NewOrder, Title = "طلب جديد", Message = "m", RelatedOrderId = orderId, CreatedAt = DateTime.UtcNow };
        Notification old = new() { Type = NotificationType.LowStock, Title = "قديم", Message = "m", CreatedAt = DateTime.UtcNow.AddHours(-2) };
        await factory.WithDbAsync(async db => { db.Notifications.AddRange(fresh, old); await db.SaveChangesAsync(); });

        var dispatcher = new PushDispatcher(app.Services.GetRequiredService<IServiceScopeFactory>(), NullLogger<PushDispatcher>.Instance);
        await dispatcher.DispatchAsync(default);
        await dispatcher.DispatchAsync(default);

        var sent = Assert.Single(sender.Sent, x => x.Endpoint == live);
        Assert.Equal($"orders/{orderId}", sent.Payload.Path);
        Assert.Equal([live], await factory.WithDbAsync(db => db.PushSubscriptions.Where(s => s.Endpoint == live || s.Endpoint == gone).Select(s => s.Endpoint).ToListAsync()));

        Assert.True(await SubscribeAsync(gone)); // tells the dashboard that this device was removed meanwhile
        foreach (var endpoint in new[] { gone, live })
            (await admin.PostAsJsonAsync("/api/v1/admin/push/unsubscribe", new { endpoint })).EnsureSuccessStatusCode();
        Assert.False(await factory.WithDbAsync(db => db.PushSubscriptions.AnyAsync(s => s.Endpoint == live)));
        await factory.WithDbAsync(db => db.Notifications.Where(n => n.Id == fresh.Id || n.Id == old.Id).ExecuteDeleteAsync());
    }

    [DbFact]
    public async Task Test_alert_to_an_expired_device_removes_it_and_asks_to_subscribe_again()
    {
        var sender = new FakeSender();
        await using var app = factory.WithWebHostBuilder(b => b.ConfigureTestServices(s =>
        {
            s.RemoveAll<IPushSender>();
            s.AddSingleton<IPushSender>(sender);
        }));
        string live = $"https://fcm.googleapis.com/fcm/send/live-{Guid.NewGuid()}", gone = $"https://fcm.googleapis.com/fcm/send/gone-{Guid.NewGuid()}";
        await factory.WithDbAsync(async db =>
        {
            db.PushSubscriptions.AddRange(new PushSubscription { Endpoint = live, P256dh = "k", Auth = "a" }, new PushSubscription { Endpoint = gone, P256dh = "k", Auth = "a" });
            await db.SaveChangesAsync();
        });

        await using var scope = app.Services.CreateAsyncScope();
        var mediator = scope.ServiceProvider.GetRequiredService<ISender>();
        await mediator.Send(new SendTestPushCommand(live));
        await Assert.ThrowsAsync<NotFoundException>(() => mediator.Send(new SendTestPushCommand(gone)));
        await Assert.ThrowsAsync<NotFoundException>(() => mediator.Send(new SendTestPushCommand(gone))); // no longer registered

        Assert.Equal([live, gone], sender.Sent.Select(s => s.Endpoint));
        Assert.Equal([live], await factory.WithDbAsync(db => db.PushSubscriptions.Where(s => s.Endpoint == live || s.Endpoint == gone).Select(s => s.Endpoint).ToListAsync()));
        await factory.WithDbAsync(db => db.PushSubscriptions.Where(s => s.Endpoint == live).ExecuteDeleteAsync());
    }

    private sealed class FakeSender : IPushSender
    {
        public List<(string Endpoint, PushPayload Payload)> Sent { get; } = [];
        public string? PublicKey => "test";
        public Task<PushSendResult> SendAsync(PushSubscription subscription, PushPayload payload, CancellationToken ct = default)
        {
            lock (Sent) Sent.Add((subscription.Endpoint, payload));
            return Task.FromResult(subscription.Endpoint.Contains("gone") ? PushSendResult.Expired : PushSendResult.Sent);
        }
    }
}
