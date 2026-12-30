using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Store.Application.Common.Interfaces;
using Store.Domain.Entities;

namespace Store.IntegrationTests;

/// <summary>The admin must stay signed in through tabs racing and lost responses, while a stolen old token still ends the session.</summary>
public class AdminSessionTests(RivalApiFactory factory) : IClassFixture<RivalApiFactory>
{
    private readonly HttpClient _client = factory.CreateClient(new() { HandleCookies = false });

    [DbFact]
    public async Task Tabs_refreshing_at_the_same_moment_all_stay_signed_in()
    {
        var token = await NewSessionAsync();
        var results = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => RefreshAsync(token)));
        Assert.All(results, r => Assert.Equal(HttpStatusCode.OK, r.Status));
        foreach (var r in results) Assert.Equal(HttpStatusCode.OK, (await RefreshAsync(r.Token!)).Status);
    }

    [DbFact]
    public async Task Lost_response_does_not_sign_out_even_days_later()
    {
        var token = await NewSessionAsync();
        await RefreshAsync(token); // the browser never stored this answer
        await AgeAsync(token, TimeSpan.FromDays(3));
        Assert.Equal(HttpStatusCode.OK, (await RefreshAsync(token)).Status);
    }

    [DbFact]
    public async Task Old_token_is_rejected_once_its_successor_was_used()
    {
        var token = await NewSessionAsync();
        var second = (await RefreshAsync(token)).Token!;
        var third = (await RefreshAsync(second)).Token!;
        await AgeAsync(token, TimeSpan.FromMinutes(5));
        Assert.Equal(HttpStatusCode.Unauthorized, (await RefreshAsync(token)).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await RefreshAsync(third)).Status); // reuse ends the whole session
    }

    [DbFact]
    public async Task Logout_ends_the_session_for_every_earlier_token()
    {
        var token = await NewSessionAsync();
        var second = (await RefreshAsync(token)).Token!;
        await SendAsync("logout", second);
        Assert.Equal(HttpStatusCode.Unauthorized, (await RefreshAsync(token)).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await RefreshAsync(second)).Status);
    }

    [DbFact]
    public async Task A_finished_session_in_another_browser_does_not_end_the_current_one()
    {
        var first = await NewSessionAsync();
        var second = (await RefreshAsync(first)).Token!;
        var third = (await RefreshAsync(second)).Token!;
        await SendAsync("logout", third);
        await AgeAsync(first, TimeSpan.FromMinutes(5));
        var current = await NewSessionAsync();

        Assert.Equal(HttpStatusCode.Unauthorized, (await RefreshAsync(first)).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await RefreshAsync(third)).Status);
        Assert.Equal(HttpStatusCode.OK, (await RefreshAsync(current)).Status);
    }

    [DbFact]
    public async Task Rejected_refresh_deletes_the_dead_cookie()
    {
        var token = await NewSessionAsync();
        await SendAsync("logout", token);
        var response = await SendAsync("refresh", token);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Contains(response.Headers.GetValues("Set-Cookie"), c => c.StartsWith("rival_refresh=;"));
    }

    private async Task<string> NewSessionAsync()
    {
        var (raw, hash) = factory.Services.GetRequiredService<IJwtTokenGenerator>().GenerateRefreshToken();
        await factory.WithDbAsync(async db =>
        {
            var admin = await db.AdminUsers.FirstAsync(a => a.Email == RivalApiFactory.AdminEmail);
            db.RefreshTokens.Add(new RefreshToken { AdminUserId = admin.Id, TokenHash = hash, ExpiresAt = DateTime.UtcNow.AddDays(30) });
            await db.SaveChangesAsync();
        });
        return raw;
    }

    private Task AgeAsync(string raw, TimeSpan age)
    {
        var hash = factory.Services.GetRequiredService<IJwtTokenGenerator>().HashRefreshToken(raw);
        var revokedAt = DateTime.UtcNow - age;
        return factory.WithDbAsync(db => db.RefreshTokens.Where(t => t.TokenHash == hash).ExecuteUpdateAsync(s => s.SetProperty(t => t.RevokedAt, revokedAt)));
    }

    private async Task<(HttpStatusCode Status, string? Token)> RefreshAsync(string token)
    {
        var response = await SendAsync("refresh", token);
        var cookie = response.Headers.TryGetValues("Set-Cookie", out var c) ? c.First(x => x.StartsWith("rival_refresh=")) : null;
        return (response.StatusCode, cookie?.Split(';')[0]["rival_refresh=".Length..]);
    }

    private Task<HttpResponseMessage> SendAsync(string action, string token)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/admin/auth/{action}");
        request.Headers.Add("Cookie", $"rival_refresh={token}");
        return _client.SendAsync(request);
    }
}
