using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Store.Application.Features.Push;

namespace Store.Api.Controllers.Admin;

/// <summary>Phone/browser notifications for the dashboard. POST for removal keeps the endpoint URL out of logs.</summary>
[Authorize(Roles = "Admin")]
[Route("api/v1/admin/push")]
public sealed class AdminPushController : ApiControllerBase
{
    public sealed record EndpointRequest(string Endpoint);

    [HttpGet("config")]
    public async Task<IActionResult> Config(CancellationToken ct) => Success(await Sender.Send(new GetPushConfigQuery(), ct));

    [HttpPost("subscribe")]
    public async Task<IActionResult> Subscribe([FromBody] SubscribePushCommand command, CancellationToken ct)
    {
        await Sender.Send(command, ct);
        return SuccessNoContent();
    }

    [HttpPost("unsubscribe")]
    public async Task<IActionResult> Unsubscribe([FromBody] EndpointRequest request, CancellationToken ct)
    {
        await Sender.Send(new UnsubscribePushCommand(request.Endpoint), ct);
        return SuccessNoContent();
    }

    [HttpPost("test")]
    public async Task<IActionResult> Test([FromBody] EndpointRequest request, CancellationToken ct)
    {
        await Sender.Send(new SendTestPushCommand(request.Endpoint), ct);
        return SuccessNoContent();
    }
}
