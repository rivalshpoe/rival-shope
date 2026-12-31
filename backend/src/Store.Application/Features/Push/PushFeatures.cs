using System.Buffers.Text;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Store.Application.Common.Exceptions;
using Store.Application.Common.Interfaces;
using Store.Domain.Entities;

namespace Store.Application.Features.Push;

/// <summary><see cref="PublicKey"/> is the VAPID public key the browser needs to subscribe.</summary>
public sealed record PushConfigDto(bool Enabled, string? PublicKey);

public sealed record GetPushConfigQuery : IRequest<PushConfigDto>;
public sealed record SubscribePushCommand(string Endpoint, string P256dh, string Auth) : IRequest<PushSubscribedDto>;
/// <summary><see cref="IsNew"/> for a device that was subscribed before means its push service rejected it since, so it was removed.</summary>
public sealed record PushSubscribedDto(bool IsNew);
public sealed record UnsubscribePushCommand(string Endpoint) : IRequest<Unit>;
/// <summary>Sends a sample notification to one registered device.</summary>
public sealed record SendTestPushCommand(string Endpoint) : IRequest<Unit>;
/// <summary>Why a device could not turn notifications on, or lost them. The error happens inside the browser, so the server log is the only trace of it.</summary>
public sealed record ReportPushProblemCommand(string Step, string Error, string? Browser) : IRequest<Unit>;

public sealed class SubscribePushCommandValidator : AbstractValidator<SubscribePushCommand>
{
    public SubscribePushCommandValidator()
    {
        RuleFor(x => x.Endpoint).Must(PushEndpoint.IsAllowed).WithMessage("خدمة الإشعارات في هذا المتصفح غير مدعومة.");
        RuleFor(x => x.P256dh).Must(v => PushEndpoint.DecodesTo(v, 65)).WithMessage("مفتاح الاشتراك غير صالح.");
        RuleFor(x => x.Auth).Must(v => PushEndpoint.DecodesTo(v, 16)).WithMessage("مفتاح الاشتراك غير صالح.");
    }
}

public sealed class ReportPushProblemCommandValidator : AbstractValidator<ReportPushProblemCommand>
{
    public ReportPushProblemCommandValidator()
    {
        RuleFor(x => x.Step).NotEmpty().MaximumLength(20);
        RuleFor(x => x.Error).NotEmpty().MaximumLength(300);
    }
}

public static class PushEndpoint
{
    public const int MaxLength = 1000;

    // The API POSTs to this URL, so only the browser vendors' push services are accepted (no SSRF).
    private static readonly string[] AllowedHosts =
        ["fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com", "push.apple.com"];

    public static bool IsAllowed(string? endpoint) =>
        endpoint is { Length: > 0 and <= MaxLength }
        && Uri.TryCreate(endpoint, UriKind.Absolute, out var uri)
        && uri.Scheme == Uri.UriSchemeHttps && uri.IsDefaultPort && uri.UserInfo.Length == 0
        && AllowedHosts.Any(h => uri.IdnHost.Equals(h, StringComparison.OrdinalIgnoreCase)
                                 || uri.IdnHost.EndsWith("." + h, StringComparison.OrdinalIgnoreCase));

    public static bool DecodesTo(string? base64Url, int bytes) =>
        base64Url is { Length: > 0 and <= 200 } && Base64Url.IsValid(base64Url, out var length) && length == bytes;
}

public sealed class GetPushConfigQueryHandler(IPushSender push) : IRequestHandler<GetPushConfigQuery, PushConfigDto>
{
    public Task<PushConfigDto> Handle(GetPushConfigQuery request, CancellationToken ct) =>
        Task.FromResult(new PushConfigDto(push.PublicKey is not null, push.PublicKey));
}

public sealed class SubscribePushCommandHandler(IApplicationDbContext db, IAuditLogger audit) : IRequestHandler<SubscribePushCommand, PushSubscribedDto>
{
    public async Task<PushSubscribedDto> Handle(SubscribePushCommand request, CancellationToken ct)
    {
        // Idempotent: the dashboard re-sends its subscription on every visit.
        var existing = await db.PushSubscriptions.FirstOrDefaultAsync(s => s.Endpoint == request.Endpoint, ct);
        var isNew = existing is null;
        if (existing is null)
        {
            existing = new PushSubscription { Endpoint = request.Endpoint };
            db.PushSubscriptions.Add(existing);
            audit.Log("PushEnabled", nameof(PushSubscription), existing.Id);
        }
        existing.P256dh = request.P256dh;
        existing.Auth = request.Auth;
        await db.SaveChangesAsync(ct);
        return new PushSubscribedDto(isNew);
    }
}

public sealed class UnsubscribePushCommandHandler(IApplicationDbContext db, IAuditLogger audit) : IRequestHandler<UnsubscribePushCommand, Unit>
{
    public async Task<Unit> Handle(UnsubscribePushCommand request, CancellationToken ct)
    {
        var existing = await db.PushSubscriptions.FirstOrDefaultAsync(s => s.Endpoint == request.Endpoint, ct);
        if (existing is null) return Unit.Value;
        db.PushSubscriptions.Remove(existing);
        audit.Log("PushDisabled", nameof(PushSubscription), existing.Id);
        await db.SaveChangesAsync(ct);
        return Unit.Value;
    }
}

public sealed class SendTestPushCommandHandler(IApplicationDbContext db, IPushSender push) : IRequestHandler<SendTestPushCommand, Unit>
{
    public async Task<Unit> Handle(SendTestPushCommand request, CancellationToken ct)
    {
        var subscription = await db.PushSubscriptions.FirstOrDefaultAsync(s => s.Endpoint == request.Endpoint, ct)
                           ?? throw new NotFoundException("هذا الجهاز غير مسجّل للإشعارات.");
        var result = await push.SendAsync(subscription, new PushPayload("إشعار تجريبي", "الإشعارات تعمل على هذا الجهاز.", null, "test"), ct);
        if (result == PushSendResult.Expired)
        {
            // Not found tells the dashboard to subscribe this device again.
            db.PushSubscriptions.Remove(subscription);
            await db.SaveChangesAsync(ct);
            throw new NotFoundException("هذا الجهاز غير مسجّل للإشعارات.");
        }
        if (result != PushSendResult.Sent)
            throw new Common.Exceptions.ValidationException("endpoint", "تعذّر إرسال الإشعار التجريبي. يُرجى المحاولة مجددًا.");
        return Unit.Value;
    }
}

public sealed class ReportPushProblemCommandHandler(ILogger<ReportPushProblemCommandHandler> logger) : IRequestHandler<ReportPushProblemCommand, Unit>
{
    public Task<Unit> Handle(ReportPushProblemCommand request, CancellationToken ct)
    {
        logger.LogWarning("Push problem at {Step}: {Error} in {Browser}", OneLine(request.Step), OneLine(request.Error), OneLine(request.Browser));
        return Task.FromResult(Unit.Value);
    }

    /// <summary>Browser text: without control characters it cannot fake extra log lines.</summary>
    private static string OneLine(string? value) =>
        new((value ?? "").Take(300).Select(c => char.IsControl(c) ? ' ' : c).ToArray());
}
