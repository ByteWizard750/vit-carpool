import {
  BadRequestException,
  Body,
  Controller,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AssistantChatRequestSchema,
  AssistantChatResponseDto,
} from '@vit-carpool/contracts';
import { AssistantService } from './assistant.service';
import { Public } from '../auth/decorators/public.decorator';

@ApiTags('assistant')
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistantService: AssistantService) {}

  @Public()
  @Post('chat')
  @ApiOperation({
    summary: 'Ask the guarded VIT Carpool AI Assistant a campus commute or app question',
  })
  async chat(
    @Body() body: unknown,
    @Req() req: any,
  ): Promise<AssistantChatResponseDto> {
    const parsed = AssistantChatRequestSchema.safeParse(body);
    if (!parsed.success) {
      const messages = parsed.error.errors.map((e) => e.message);
      throw new BadRequestException({
        statusCode: 400,
        message: messages.join('; '),
        error: 'Bad Request',
      });
    }

    const clientIp =
      (req?.ip as string) ||
      (req?.headers?.['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      'unknown';
    const userId = req?.user?.sub || req?.user?.id;
    const rateLimitKey = userId ? `user:${userId}` : `ip:${clientIp}`;

    return this.assistantService.chat(parsed.data, rateLimitKey);
  }
}
