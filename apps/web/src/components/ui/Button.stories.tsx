import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from './Button.tsx';

const meta = {
  title: '工作台组件/按钮',
  component: Button,
  args: { children: '预览交付', variant: 'accent', size: 'md' },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {};
export const Disabled: Story = { args: { isDisabled: true } };
export const Variants: Story = {
  render: () => (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <Button variant="ink">开始生成</Button>
      <Button variant="accent">预览交付</Button>
      <Button variant="outline">返回</Button>
      <Button variant="danger">删除草稿</Button>
    </div>
  ),
};
